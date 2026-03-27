"use strict";
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';

import * as tl from 'azure-pipelines-task-lib/task';
import * as trm from 'azure-pipelines-task-lib/toolrunner';

// TODO: Maybe use Octokit.js instead of a generic HTTP client?  https://github.com/octokit/octokit.js
//import { Octokit, App } from "octokit";
import httpClient = require("typed-rest-client/HttpClient");
import httpInterfaces = require("typed-rest-client/Interfaces");

import { VersionInfo } from "./models";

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
    private httpCallbackClient: httpClient.HttpClient;  // TODO: Can we use Octokit.js instead of a generic HTTP client? https://github.com/octokit/octokit.js

    constructor(githubPat: string | undefined, explicitVersioning: boolean = false) {
        this.explicitVersioning = explicitVersioning;
        let proxyUrl: string = tl.getVariable("agent.proxyurl") || '';

        const timeout: number = this.getRequestTimeout();
        // TODO: Can octokit.js accept these resilience and timeout parameters?
        var requestOptions: httpInterfaces.IRequestOptions = {
            allowRetries: true,
            maxRetries: 3,
            socketTimeout: timeout,
            globalAgentOptions: {
                timeout: timeout
            }
        };

        if (proxyUrl) {
            // TODO: Can octokit.js accept these proxy-related parameters?
            requestOptions.proxy = {
                proxyUrl: proxyUrl,
                proxyUsername: tl.getVariable("agent.proxyusername"),
                proxyPassword: tl.getVariable("agent.proxypassword"),
                proxyBypassHosts: tl.getVariable("agent.proxybypasslist") ? JSON.parse(tl.getVariable("agent.proxybypasslist")!) : null
            }
        }

        this.httpCallbackClient = new httpClient.HttpClient(tl.getVariable("AZURE_HTTP_USER_AGENT"), null!, requestOptions);
    }

    public async getVersionInfo(versionSpec: string, includePreviewVersions: boolean, matchingVersionSpec?: string): Promise<VersionInfo> {
        // TODO: First must find out if versionSpec is an explicit version of a wildcard ('1.x' or '1.0.x' or similar).
        // TODO: Probably needs to fetch and save JSON document to a field of this class from this GitHub API call: GET https://api.github.com/repos/github/copilot-cli/releases
        // TODO: Needs special handling of versionSpec == 'latest' to fetch the latest release version from GitHub Releases API
        // TODO: Find a newest release that matches the versionSpec wildcard pattern, and return its actual version.
        // TODO: When fetching from GitHub API, dont forget to pass these headers:
        //   "Accept": "application/vnd.github+json"
        //   "Authorization": `Bearer ${this.githubPat}`
        //   "X-GitHub-Api-Version": "2022-11-28"
        return new VersionInfo({ version: "1.0" });  // TODO: This is a stub. Implement actual functionality!
    }

    public getDownloadUrl(versionInfo: VersionInfo): string {
        // TODO: Find asset download URL in the JSON document that was fetched and cached by getVersionInfo function from https://api.github.com/repos/github/copilot-cli/releases
        // TODO: The asset must be selected according to OS name and architecture, for example, 'copilot-win32-x64.zip' is for Windows 64-bit; 'copilot-linux-x64.tar.gz' is for Linux 64-bit.
        return '';  // TODO: This is a stub. Implement actual functionality!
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
