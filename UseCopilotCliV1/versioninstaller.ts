"use strict";
import * as path from 'path';
import * as fs from "fs";
import * as semver from 'semver';
import * as tl from 'azure-pipelines-task-lib/task';
import * as toolLib from 'azure-pipelines-tool-lib/tool';
import { VersionInfo } from "./models"
import { tinyGuid } from 'azure-pipelines-tasks-utility-common/tinyGuidUtility'

export class VersionInstaller {
    constructor(githubPat: string | undefined, installationPath: string) {
        try {
            tl.exist(installationPath) || tl.mkdirP(installationPath);
        }
        catch (ex: unknown) {
            const errorMessage = ex instanceof Error ? ex.message : String(ex);
            throw tl.loc("UnableToAccessPath", installationPath, errorMessage);
        }

        this.githubPat = githubPat!;
        this.installationPath = installationPath;
    }

    /**
     * Install a single version from a versionInfo
     * Extracts the archive into the installationPath folder.
     * The archive contains a single executable file named copilot or copilot.exe, depending on the platform.
     *
     * @param versionInfo the versionInfo object with all information from the version
     * @param downloadUrl The download url of the sdk / runtime.
     */
    public async downloadAndInstall(versionInfo: VersionInfo, downloadUrl: string): Promise<void> {
        if (!versionInfo || !versionInfo.getVersion() || !downloadUrl || !this.isValidHttpUrl(downloadUrl)) {
            throw tl.loc("VersionCanNotBeDownloadedFromUrl", versionInfo, downloadUrl);
        }

        let version = versionInfo.getVersion();
        try {
            try {
                var downloadPath = await toolLib.downloadToolWithRetries(downloadUrl, undefined, undefined, {
                    "Accept": "application/vnd.github+json",
                    "Authorization": `Bearer ${this.githubPat}`,
                    "X-GitHub-Api-Version": "2022-11-28"
                });
            }
            catch (ex) {
                const errorMessage = ex instanceof Error ? ex.message : String(ex);
                throw errorMessage;
            }

            // Extract
            console.log(tl.loc("ExtractingPackage", downloadPath));
            try {
                let tempDirectory = tl.getVariable('Agent.TempDirectory');
                let extDirectory = path.join(tempDirectory!, tinyGuid());
                var extPath = tl.osType().match(/^Win/) ? await toolLib.extractZip(downloadPath, extDirectory) : await toolLib.extractTar(downloadPath);
            }
            catch (ex) {
                throw tl.loc("FailedWhileExtractingPacakge", ex);
            }

            // Copy folders
            tl.debug(tl.loc("CopyingFoldersIntoPath", this.installationPath));
            var allRootLevelEnteriesInDir: string[] = tl.ls("", [extPath]).map(name => path.join(extPath, name));
            var directoriesTobeCopied: string[] = allRootLevelEnteriesInDir.filter(path => fs.lstatSync(path).isDirectory());
            if (directoriesTobeCopied.length > 0) {
                directoriesTobeCopied.forEach((directoryPath) => {
                    tl.cp(directoryPath, this.installationPath, "-rf", false);
                });
            }

            // Copy files
            try {
                if (this.isLatestInstalledVersion(version)) {
                    tl.debug(tl.loc("CopyingFilesIntoPath", this.installationPath));
                    var filesToBeCopied = allRootLevelEnteriesInDir.filter(path => !fs.lstatSync(path).isDirectory());
                    filesToBeCopied.forEach((filePath) => {
                        let destPath = path.join(this.installationPath, path.basename(filePath));
                        tl.cp(filePath, this.installationPath, "-f", false);
                        if (process.platform !== 'win32') {
                            fs.chmodSync(destPath, 0o755);
                        }
                    });
                }
            }
            catch (ex) {
                tl.warning(tl.loc("FailedToCopyTopLevelFiles", this.installationPath, ex));
            }

            // Cache tool
            this.createInstallationCompleteFile(versionInfo);

            console.log(tl.loc("SuccessfullyInstalled", version));
        }
        catch (ex) {
            throw tl.loc("FailedWhileInstallingVersionAtPath", version, this.installationPath, ex);
        }
    }

    /**
     * This checks if an explicit version is installed.
     * This doesn't work with a search pattern like 1.0.x.
     * @param version An explicit version. Like 1.0.1
     */
    public isVersionInstalled(version: string): boolean {
        if (!toolLib.isExplicitVersion(version)) {
            throw tl.loc("ExplicitVersionRequired", version);
        }

        var isInstalled: boolean = false;
        isInstalled = tl.exist(path.join(this.installationPath, version)) && tl.exist(path.join(this.installationPath, `${version}.complete`));
        isInstalled ? console.log(tl.loc("VersionFoundInCache", version)) : console.log(tl.loc("VersionNotFoundInCache", version));
        return isInstalled;
    }

    private createInstallationCompleteFile(versionInfo: VersionInfo): void {
        tl.debug(tl.loc("CreatingInstallationCompeleteFile", versionInfo.getVersion()));
        var pathToVersionCompleteFile: string = "";
        let cliVersion = versionInfo.getVersion();
        pathToVersionCompleteFile = path.join(this.installationPath, `${cliVersion}.complete`);
        tl.writeFile(pathToVersionCompleteFile, `{ "version": "${cliVersion}" }`);
    }

    private versionCompareFunction(versionA: string, versionB: string): number {
        if (!toolLib.isExplicitVersion(versionA) || !toolLib.isExplicitVersion(versionB)) {
            throw tl.loc("VersionsCanNotBeCompared", versionA, versionB);
        }

        return semver.compare(versionA, versionB);
    }

    private isLatestInstalledVersion(version: string): boolean {
        var pathTobeChecked = path.join(this.installationPath, version);
        if (!tl.exist(pathTobeChecked)) {
            throw tl.loc("PathNotFoundException", pathTobeChecked);
        }

        var allEnteries: string[] = tl.ls("", [pathTobeChecked]).map(name => path.join(pathTobeChecked, name));
        var folderPaths: string[] = allEnteries.filter(element => fs.lstatSync(element).isDirectory());
        var isLatest: boolean = folderPaths.findIndex(folderPath => {
            try {
                let versionFolderName = path.basename(folderPath);
                tl.debug(tl.loc("ComparingInstalledFolderVersions", version, versionFolderName));
                return this.versionCompareFunction(versionFolderName, version) > 0;
            }
            catch (ex) {
                // no op, folder name might not be in version format
            }
        }) < 0;

        var filePaths: string[] = allEnteries.filter(element => !fs.lstatSync(element).isDirectory());
        isLatest = isLatest && filePaths.findIndex(filePath => {
            try {
                var versionCompleteFileName = this.getVersionCompleteFileName(path.basename(filePath));
                tl.debug(tl.loc("ComparingInstalledFileVersions", version, versionCompleteFileName));
                return this.versionCompareFunction(versionCompleteFileName, version) > 0
            }
            catch (ex) {
                // no op, file name might not be in version format
            }
        }) < 0;

        isLatest ? tl.debug(tl.loc("VersionIsLocalLatest", version, this.installationPath)) : tl.debug(tl.loc("VersionIsNotLocalLatest", version, this.installationPath));
        return isLatest;
    }

    private getVersionCompleteFileName(name: string): string {
        if (name && name.endsWith(".complete")) {
            var parts = name.split('.');
            var fileNameWithoutExtensionLength = name.length - (parts[parts.length - 1].length + 1);
            if (fileNameWithoutExtensionLength > 0) {
                return name.substr(0, fileNameWithoutExtensionLength);
            }
        }

        throw tl.loc("FileNameNotCorrectCompleteFileName", name);
    }

    private isValidHttpUrl(urlString: string): boolean {
        if (!urlString || urlString.trim().length === 0) {
            return false;
        }
        try {
            const u = new URL(urlString);
            return u.protocol === "http:" || u.protocol === "https:";
        } catch {
            return false;
        }
    }

    private setFileAttribute(file: string, mode: string): void {
        fs.chmodSync(file, mode);
    }

    private githubPat: string;
    private installationPath: string;
}
