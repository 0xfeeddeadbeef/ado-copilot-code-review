"use strict";
import * as semver from 'semver';
import * as tl from 'azure-pipelines-task-lib/task';

import { Octokit } from "@octokit/rest";
import { HttpsProxyAgent } from "https-proxy-agent";

import { VersionInfo } from "./models";

type GitHubRelease = Awaited<ReturnType<Octokit["rest"]["repos"]["getLatestRelease"]>>["data"];

const REPO_OWNER = "github";
const REPO_NAME = "copilot-cli";

const nodeVersion = parseInt(process.version.split('.')[0].replace('v', ''));
if (nodeVersion > 16) {
    require("dns").setDefaultResultOrder("ipv4first");
    tl.debug("Set default DNS lookup order to ipv4 first");
}

if (nodeVersion > 19) {
    require("net").setDefaultAutoSelectFamily(false);
    tl.debug("Set default auto select family to false");
}

export class CopilotCliVersionFetcher {
    private explicitVersioning: boolean = false;
    private octokit: Octokit;
    private releasesCache: GitHubRelease[] | null = null;

    constructor(githubPat: string | undefined, explicitVersioning: boolean = false) {
        this.explicitVersioning = explicitVersioning;
        let proxyUrl: string = tl.getVariable("agent.proxyurl") || '';
        const timeout: number = this.getRequestTimeout();

        const requestOptions: Record<string, unknown> = { timeout };

        if (proxyUrl) {
            let useProxy = true;

            const bypassListRaw = tl.getVariable("agent.proxybypasslist");
            if (bypassListRaw) {
                const bypassList: string[] = JSON.parse(bypassListRaw);
                useProxy = !bypassList.some(pattern => new RegExp(pattern, 'i').test("api.github.com"));
            }

            if (useProxy) {
                const proxyUsername = tl.getVariable("agent.proxyusername");
                const proxyPassword = tl.getVariable("agent.proxypassword");
                if (proxyUsername) {
                    const url = new URL(proxyUrl);
                    url.username = proxyUsername;
                    if (proxyPassword) {
                        url.password = proxyPassword;
                    }
                    proxyUrl = url.toString();
                }
                requestOptions.agent = new HttpsProxyAgent(proxyUrl);
            }
        }

        this.octokit = new Octokit({
            auth: githubPat,
            userAgent: tl.getVariable("AZURE_HTTP_USER_AGENT"),
            request: requestOptions,
        });
    }

    public async getVersionInfo(versionSpec: string, includePreviewVersions: boolean): Promise<VersionInfo> {
        if (versionSpec === 'latest') {
            // Use the dedicated endpoint — avoids fetching all releases
            const { data: release } = await this.octokit.rest.repos.getLatestRelease({
                owner: REPO_OWNER,
                repo: REPO_NAME,
            });

            // Seed the cache so getDownloadUrl() can find this release
            this.releasesCache = [release];
            return new VersionInfo({ version: this.normalizeTagName(release.tag_name) });
        }

        const releases = await this.fetchReleases();

        // Filter: exclude drafts; exclude prereleases unless requested
        const candidates = releases.filter(r => !r.draft && (includePreviewVersions || !r.prerelease));

        if (candidates.length === 0) {
            throw tl.loc("MatchingVersionNotFound", versionSpec);
        }

        let matched: GitHubRelease | undefined;

        if (versionSpec.includes('x')) {
            // Wildcard pattern like 1.x or 1.0.x — find newest matching release
            matched = candidates.find(r => {
                const ver = this.normalizeTagName(r.tag_name);
                return semver.valid(ver) !== null && semver.satisfies(ver, versionSpec);
            });
        } else {
            // Explicit version — find exact match
            matched = candidates.find(r => this.normalizeTagName(r.tag_name) === versionSpec);
        }

        if (!matched) {
            throw tl.loc("MatchingVersionNotFound", versionSpec);
        }

        return new VersionInfo({ version: this.normalizeTagName(matched.tag_name) });
    }

    public getDownloadUrl(versionInfo: VersionInfo): string {
        if (!this.releasesCache) {
            throw new Error("Releases have not been fetched yet. Call getVersionInfo() first.");
        }

        const version = versionInfo.getVersion();
        const release = this.releasesCache.find(r => this.normalizeTagName(r.tag_name) === version);
        if (!release) {
            throw tl.loc("MatchingVersionNotFound", version);
        }

        const ext = process.platform === 'win32' ? 'zip' : 'tar.gz';
        const expectedName = `copilot-${process.platform}-${process.arch}.${ext}`;
        const asset = release.assets.find((a: { name: string; url: string }) => a.name === expectedName);
        if (!asset) {
            throw tl.loc("MatchingVersionNotFound", `${version} (asset: ${expectedName})`);
        }

        return asset.url;
    }

    private async fetchReleases(): Promise<GitHubRelease[]> {
        if (this.releasesCache) {
            return this.releasesCache;
        }

        const releases = await this.octokit.paginate(
            "GET /repos/{owner}/{repo}/releases",
            { owner: REPO_OWNER, repo: REPO_NAME, per_page: 100 }
        ) as GitHubRelease[];

        this.releasesCache = releases;
        return releases;
    }

    private normalizeTagName(tagName: string): string {
        return tagName.startsWith('v') ? tagName.substring(1) : tagName;
    }

    private getRequestTimeout(): number {
        let timeout = 60_000 * 5;
        const inputValue: string = tl.getInput('requestTimeout', false) || '300000';
        if (!(Number.isNaN(Number(inputValue)))) {
            const maxTimeout = 60_000 * 10;
            timeout = Math.min(parseInt(inputValue), maxTimeout);
        }
        return timeout;
    }
}
