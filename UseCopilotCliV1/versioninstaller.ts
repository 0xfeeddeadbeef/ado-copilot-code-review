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
      * Extracts the archive into a version-specific folder under installationPath.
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
                    "Accept": "application/octet-stream",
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

            const versionInstallationPath = this.getVersionInstallationPath(version);
            tl.exist(versionInstallationPath) || tl.mkdirP(versionInstallationPath);

            // Copy folders
            tl.debug(tl.loc("CopyingFoldersIntoPath", versionInstallationPath));
            var allRootLevelEnteriesInDir: string[] = tl.ls("", [extPath]).map(name => path.join(extPath, name));
            var directoriesTobeCopied: string[] = allRootLevelEnteriesInDir.filter(entryPath => fs.lstatSync(entryPath).isDirectory());
            if (directoriesTobeCopied.length > 0) {
                directoriesTobeCopied.forEach((directoryPath) => {
                    tl.cp(directoryPath, versionInstallationPath, "-rf", false);
                });
            }

            // Copy files into the version-specific folder.
            var filesToBeCopied: string[] = allRootLevelEnteriesInDir.filter(entryPath => !fs.lstatSync(entryPath).isDirectory());
            filesToBeCopied.forEach((filePath) => {
                this.copyFileToDirectory(filePath, versionInstallationPath);
            });

            // Copy files into top-level installation path if this is the latest installed version.
            let shouldCopyFiles: boolean = true;
            try {
                shouldCopyFiles = this.isLatestInstalledVersion(version);
            }
            catch (ex) {
                tl.warning(tl.loc("FailedToCopyTopLevelFiles", this.installationPath, ex));
            }

            if (shouldCopyFiles) {
                tl.debug(tl.loc("CopyingFilesIntoPath", this.installationPath));
                filesToBeCopied.forEach((filePath) => {
                    this.copyFileToDirectory(filePath, this.installationPath);
                });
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
        const versionInstallationPath = this.getVersionInstallationPath(version);
        const cliExecutablePath = path.join(versionInstallationPath, this.getExecutableName());

        isInstalled = tl.exist(versionInstallationPath)
            && tl.exist(path.join(this.installationPath, `${version}.complete`))
            && tl.exist(cliExecutablePath);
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
        const versionInstallationPath = this.getVersionInstallationPath(version);
        if (!tl.exist(versionInstallationPath)) {
            throw tl.loc("PathNotFoundException", versionInstallationPath);
        }

        const cliExecutablePath = path.join(versionInstallationPath, this.getExecutableName());
        if (!tl.exist(cliExecutablePath)) {
            throw tl.loc("PathNotFoundException", cliExecutablePath);
        }

        var allEnteries: string[] = tl.ls("", [this.installationPath]).map(name => path.join(this.installationPath, name));
        var folderPaths: string[] = allEnteries.filter(element => fs.lstatSync(element).isDirectory());
        let isLatest: boolean = folderPaths.findIndex(folderPath => {
            try {
                const versionFolderName = path.basename(folderPath);
                if (!toolLib.isExplicitVersion(versionFolderName)) {
                    return false;
                }

                const folderCliExecutablePath = path.join(folderPath, this.getExecutableName());
                if (!tl.exist(folderCliExecutablePath)) {
                    return false;
                }

                tl.debug(tl.loc("ComparingInstalledFolderVersions", version, versionFolderName));
                return this.versionCompareFunction(versionFolderName, version) > 0;
            }
            catch (ex) {
                // no op, folder name might not be in version format
            }
            return false;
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
            return false;
        }) < 0;

        isLatest ? tl.debug(tl.loc("VersionIsLocalLatest", version, this.installationPath)) : tl.debug(tl.loc("VersionIsNotLocalLatest", version, this.installationPath));
        return isLatest;
    }

    private copyFileToDirectory(filePath: string, destinationDirectory: string): void {
        const destinationPath = path.join(destinationDirectory, path.basename(filePath));
        tl.cp(filePath, destinationDirectory, "-f", false);
        if (process.platform !== 'win32') {
            fs.chmodSync(destinationPath, 0o755);
        }
    }

    private getVersionInstallationPath(version: string): string {
        return path.join(this.installationPath, version);
    }

    private getExecutableName(): string {
        return process.platform === 'win32' ? 'copilot.exe' : 'copilot';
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
