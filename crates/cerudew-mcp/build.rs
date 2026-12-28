fn main() {
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        use tauri_winres::{VersionInfo, WindowsResource};

        // The MCP host is a separate executable. Tauri only stamps the main binary.
        const ICON: &str = "../../src-tauri/icons/icon.ico";
        println!("cargo:rerun-if-changed={ICON}");
        println!("cargo:rerun-if-env-changed=CERUDEW_RELEASE_TAG");
        let mut resource = WindowsResource::new();
        resource
            .set_icon(ICON)
            .set("ProductName", "Cerudew")
            .set("FileDescription", "Cerudew MCP Host")
            .set("CompanyName", "Ki2Neon")
            .set("OriginalFilename", "cerudew-mcp.exe");

        // Keep the host's own file version and identify the distribution by its tag.
        if let Ok(tag) = std::env::var("CERUDEW_RELEASE_TAG") {
            let version = tag.strip_prefix('v').expect("release tag starts with v");
            let mut parts = version.split('.').map(|part| part.parse::<u16>().unwrap());
            let mut packed = 0_u64;
            for shift in [48, 32, 16] {
                packed |= u64::from(parts.next().expect("major.minor.patch")) << shift;
            }
            assert!(parts.next().is_none(), "expected a stable release");
            resource
                .set("ProductVersion", version)
                .set_version_info(VersionInfo::PRODUCTVERSION, packed);
        }
        resource.compile().expect("embed Cerudew MCP resources");
    }
}
