"use strict";
import * as path from 'path';
import * as tl from 'azure-pipelines-task-lib/task';
import { CopilotCliVersionFetcher } from "./versionfetcher";
import { VersionInstaller } from "./versioninstaller";
import { VersionInfo, VersionParts } from "./models";

async function run() {
    let versionSpec = tl.getInput('version');
    let installationPath = tl.getInput('installationPath');
    if (!installationPath || installationPath.length == 0) {
        installationPath = path.join(tl.getVariable('Agent.ToolsDirectory')!, 'copilot-cli');
    }

    if (versionSpec) {
        let githubPat: string | undefined = tl.getInput('githubPat', true);
        let includePreviewVersions: boolean = tl.getBoolInput('includePreviewVersions');

        await installCopilotCli(githubPat, installationPath, versionSpec, includePreviewVersions);
        tl.prependPath(installationPath);
    }
}

async function installCopilotCli(
    githubPat: string | undefined,
    installationPath: string,
    versionSpec: string | null,
    includePreviewVersions: boolean) {

    let versionFetcher = new CopilotCliVersionFetcher(githubPat);
    let copilotCliInstaller = new VersionInstaller(githubPat, installationPath);

    // High-level TODO:
    // If versionSpec resolves to a specific, non-wildcard version: check if it is already installed.
    // If not installed, fetch its corresponding platform-specific asset archive from Copilot CLI release artifacts.

    if (versionSpec) {
        console.log(tl.loc("ToolToInstall", versionSpec));
        let versionSpecParts = new VersionParts(versionSpec);
        let versionInfo: VersionInfo = await versionFetcher.getVersionInfo(versionSpecParts.versionSpec, includePreviewVersions);

        if (!versionInfo) {
            throw tl.loc("MatchingVersionNotFound", versionSpecParts.versionSpec);
        }

        if (!copilotCliInstaller.isVersionInstalled(versionInfo.getVersion())) {
            await copilotCliInstaller.downloadAndInstall(versionInfo, versionFetcher.getDownloadUrl(versionInfo));
        } else {
            console.log('The version %s of GitHub Copilot CLI is already installed.', versionInfo.getVersion());
        }
    } else {
        // No versionSpec was give. Install the latest released version.
        console.log(tl.loc("ToolToInstall", 'latest'));
        // The `latest` argument is a special token that means to fetch the latest release.
        let versionInfo: VersionInfo = await versionFetcher.getVersionInfo('latest', includePreviewVersions);

        if (!versionInfo) {
            throw tl.loc("MatchingVersionNotFound", 'latest');
        }
        if (!copilotCliInstaller.isVersionInstalled(versionInfo.getVersion())) {
            await copilotCliInstaller.downloadAndInstall(versionInfo, versionFetcher.getDownloadUrl(versionInfo));
        } else {
            console.log('The latest version of GitHub Copilot CLI is already installed.');
        }
    }
}

const taskManifestPath = path.join(__dirname, "task.json");
const packagingCommonManifestPath = path.join(__dirname, "node_modules/azure-pipelines-tasks-packaging-common/module.json");
tl.debug("Setting resource path to " + taskManifestPath);
tl.setResourcePath(taskManifestPath);
tl.setResourcePath(packagingCommonManifestPath);

run()
    .then(() => tl.setResult(tl.TaskResult.Succeeded, ""))
    .catch((error) => tl.setResult(tl.TaskResult.Failed, !!error.message ? error.message : error));
