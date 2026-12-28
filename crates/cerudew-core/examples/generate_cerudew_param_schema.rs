fn main() {
    let json = cerudew_core::cerudew_param_schema_json();
    if std::env::args().nth(1).as_deref() == Some("--write") {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../src/features/cerudew-completion/schema/cerudew-param-schema.json");
        std::fs::write(path, json).expect("write generated Cerudew parameter schema");
    } else {
        print!("{json}");
    }
}
