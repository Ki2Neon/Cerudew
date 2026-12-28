// Read the finished packages without running the installers or their custom actions.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync } from "node:fs";
import { join } from "node:path";

const installed = join(process.env.ProgramFiles ?? "", "7-Zip", "7z.exe");
const seven = existsSync(installed) ? installed : "7z.exe";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const pdfiumDigest = "b9324fe77556753e24443b8ff1d03b39a3aa01ccd6e56e7debb82922438e8965";
// Large cabinet and Lite payloads exceed Node's captured-output limit.
function extract(path, ...args) {
  const fd = openSync(path, "w");
  try {
    execFileSync(seven, ["x", "-so", ...args], { stdio: ["ignore", fd, "pipe"], windowsHide: true });
  } finally {
    closeSync(fd);
  }
}

function fileDigest(path) {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, "r");
  try {
    for (let n; (n = readSync(fd, buffer)) > 0;) hash.update(buffer.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

const unpack = (...args) => execFileSync(seven, args, { maxBuffer: 128 * 1024 * 1024, windowsHide: true });

// Leave old releases untouched. Never publish a directory mixing the two policies.
export function verifyWindowsOutput(names) {
  const stale = names.filter(name => /with-webview2|webview2-terms\.txt|microsoftedge|msedgewebview2/iu.test(name));
  assert.equal(stale.length, 0, "Move obsolete WebView2 files out of artifacts/windows before packaging: " + stale.join(", "));
}

const downloader = /DownloadAndInvokeBootstrapper|InvokeStandalone|Invoke-WebRequest|NSISdl::download|MicrosoftEdgeWebView2(?:Setup|RuntimeInstaller\w*)\.exe/iu;

export function verifyInstallerScripts(nsis, wix) {
  // The NSIS template always contains inactive preprocessor branches. Verify
  // that no install, bootstrap or update branch can be selected.
  for (const key of ["INSTALLWEBVIEW2MODE", "WEBVIEW2BOOTSTRAPPERPATH", "WEBVIEW2INSTALLERPATH", "MINIMUMWEBVIEW2VERSION"]) {
    const definitions = nsis.match(new RegExp("^!define " + key + " .*", "gm"));
    assert.deepEqual(definitions, ['!define ' + key + ' ""'], "Expected empty NSIS setting " + key);
  }
  const active = nsis.replace(/^\s*!if "\$\{INSTALLWEBVIEW2MODE\}" == "(?:downloadBootstrapper|embedBootstrapper|offlineInstaller)"[\s\S]*?^\s*!endif/gmu, "");
  assert.doesNotMatch(active, downloader, "Unexpected WebView2 installer action in NSIS");
  // WiX source paths include the directory name "no-webview2".
  assert.doesNotMatch(wix, /MicrosoftEdgeWebView2|msedgewebview2\.exe|bootstrapper|InvokeStandalone|Invoke-WebRequest|WVRTINSTALLED/iu,
    "Unexpected WebView2 installer action in WiX");
}

export function verifyMsiStrings(strings) {
  assert.ok(strings.includes("WixUIValidatePath"), "Missing MSI action data");
  assert.ok(!downloader.test(strings), "Unexpected WebView2 installer action in MSI");
}

// WiX assigns a fresh identifier to each bundled resource at build time.
// Bind the expected cabinet member to the PDFium directory and source in this build.
export function pdfiumCabinetId(wix) {
  const resource = /<Directory [^>]*Name="pdfium">\s*<Component [^>]*>\s*<File Id="(PathFile_I[a-f0-9]{32})" Source="[^"]*[\\/]pdfium[\\/]pdfium\.dll"\s*\/>\s*<\/Component>\s*<\/Directory>/gu;
  const matches = [...wix.matchAll(resource)];
  assert.equal(matches.length, 1, "Expected one PDFium DLL in the WiX configuration");
  return matches[0][1];
}

export function liteCabinetId(wix) {
  const resource = /<Directory [^>]*Name="image-models">\s*<Component [^>]*>\s*<File Id="(PathFile_I[a-f0-9]{32})" Source="[^"]*[\\/]image-models[\\/]birefnet-lite\.zlib"\s*\/>\s*<\/Component>\s*<\/Directory>/gu;
  const matches = [...wix.matchAll(resource)];
  assert.equal(matches.length, 1, "Expected one BiRefNet Lite model in the WiX configuration");
  return matches[0][1];
}

export function verifyPackageContents(format, listing, pdfiumId, liteId) {
  const paths = [...listing.matchAll(/^Path = (.+)$/gmu)].map(match => match[1].replaceAll("\\", "/"));
  assert.ok(paths.length, "No archive entries reported for " + format);
  for (const path of paths) {
    assert.doesNotMatch(path, /webview2|microsoftedge|bootstrapper|nsisdl\.dll/iu, "Unexpected WebView2 component in " + format);
  }
  if (format === "msi") {
    // Inspect the compound streams as well as the files inside app.cab.
    assert.deepEqual(paths.filter(path => /\.cab$/iu.test(path)), ["app.cab"]);
    for (const path of paths.filter(path => /^Binary\./iu.test(path))) {
      assert.match(path, /^Binary\.WixUI(?:Wixca|_Bmp_(?:Up|New|Banner|Dialog)|_Ico_(?:Info|Exclam))$/u,
        "Unreviewed MSI binary " + path);
    }
  } else if (format === "cab") {
    assert.deepEqual(paths.sort(), ["Bin_cerudew_mcp.exe", "Path", pdfiumId, liteId].sort(), "Unexpected MSI payload");
  } else {
    assert.equal(format, "nsis");
    const payload = paths.filter(path => !/^\$PLUGINSDIR\/(?:(?:LangDLL|nsDialogs|StartMenu|System|nsis_tauri_utils)\.dll|modern-wizard\.bmp)$/iu.test(path));
    // 7-Zip versions differ on whether the NSIS WriteUninstaller output
    // appears as a file. Match the exact root path at most once.
    const expected = ["image-models/birefnet-lite.zlib", "cerudew-mcp.exe", "cerudew.exe", "pdfium/pdfium.dll"];
    if (payload.includes("uninstall.exe")) expected.push("uninstall.exe");
    assert.deepEqual(payload.sort(), expected.sort(), "Unexpected NSIS payload");
  }
}

export function verifyInstallers({ nsis, msi, release, exe, sidecar }) {
  const base = readFileSync(exe);
  const marker = "__TAURI_BUNDLE_TYPE_VAR_UNK";
  const offset = base.indexOf(marker);
  assert.ok(offset >= 0 && offset === base.lastIndexOf(marker), "Review Tauri's bundle type marker");
  const cab = join(release, "cerudew-payload.cab");
  const list = (...args) => unpack("l", "-slt", "-ba", ...args).toString("utf8");
  verifyPackageContents("nsis", list(nsis));
  verifyPackageContents("msi", list("-tCompound", msi));
  verifyMsiStrings(unpack("x", "-tCompound", "-so", msi, "!_StringData").toString("latin1"));
  extract(cab, "-tCompound", msi, "app.cab");
  const wix = readFileSync(join(release, "wix/x64/main.wxs"), "utf8");
  const pdfium = pdfiumCabinetId(wix);
  const lite = liteCabinetId(wix);
  verifyPackageContents("cab", list(cab), pdfium, lite);
  const expectedModel = fileDigest(join(import.meta.dirname, "../src-tauri/image-models/birefnet-lite.zlib"));
  for (const [archive, binary, companion, type, library, model] of [
    [nsis, "cerudew.exe", "cerudew-mcp.exe", "NSS", "pdfium\\pdfium.dll", "image-models\\birefnet-lite.zlib"],
    [cab, "Path", "Bin_cerudew_mcp.exe", "MSI", pdfium, lite],
  ]) {
    const path = join(release, "verify-model.zlib");
    try {
      extract(path, archive, model);
      assert.equal(fileDigest(path), expectedModel, "Wrong BiRefNet Lite in " + archive);
    } finally {
      rmSync(path, { force: true });
    }
    // Tauri changes only the three-byte bundle type between the two formats.
    base.write(type, offset + marker.length - 3, "ascii");
    assert.equal(sha256(unpack("x", "-so", archive, binary)), sha256(base), "Wrong Cerudew in " + archive);
    assert.equal(sha256(unpack("x", "-so", archive, companion)), sha256(readFileSync(sidecar)), "Wrong MCP in " + archive);
    assert.equal(sha256(unpack("x", "-so", archive, library)), pdfiumDigest, "Wrong PDFium in " + archive);
  }
  console.log("Verified Cerudew, MCP, PDFium and BiRefNet Lite in both installers without a WebView2 runtime or bootstrapper.");
}
