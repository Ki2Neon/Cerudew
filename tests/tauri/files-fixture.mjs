import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// A searchable two-page PDF with an explicit text layer, built locally.
function pdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ...[6, 7].map(
      (id) =>
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 250 175] /Resources << /Font << /F1 5 0 R >> >> /Contents " +
        id +
        " 0 R >>",
    ),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...["Cover", "Dimension 25"].map((text) => {
      const body = "BT /F1 18 Tf 20 80 Td (" + text + ") Tj ET";
      return "<< /Length " + body.length + " >>\nstream\n" + body + "\nendstream";
    }),
  ];
  let content = "%PDF-1.4\n";
  let xref = "xref\n0 8\n0000000000 65535 f \n";
  objects.forEach((object, i) => {
    xref += String(content.length).padStart(10, "0") + " 00000 n \n";
    content += i + 1 + " 0 obj\n" + object + "\nendobj\n";
  });
  return content + xref + "trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n" + content.length + "\n%%EOF\n";
}

export function createFilerFixture(root, config) {
  const other = join(dirname(root), "files-archive");
  const state = join(config, "state");
  for (const folder of [other, state, join(root, "images"), join(root, "docs"), join(root, ".obsidian")]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(join(root, ".obsidian", "app.json"), '{"preserved":true}');
  copyFileSync(join(import.meta.dirname, "../../src-tauri/icons/32x32.png"), join(root, "images", "図.png"));
  writeFileSync(join(root, "docs", "設計.md"), '# 設計\r\n\r\n![図](../images/図.png "平面図")\r\n');
  writeFileSync(join(root, "資料.pdf"), pdf());
  for (const asset of ["gears.glb", "sea.webm"]) {
    copyFileSync(join(import.meta.dirname, "../../crates/cerudew-core/assets/dummy", asset), join(root, asset));
  }
  writeFileSync(join(other, "参照.md"), "[図](../files-workspace/images/図.png#部品)\n");
  const history = ["outside-one", "outside-two"].map(id => {
    const dir = join(dirname(root), id);
    mkdirSync(dir, { recursive: true });
    const fileName = id + ".md";
    const filePath = join(dir, fileName);
    writeFileSync(filePath, "# " + id + "\n");
    return { fileName, filePath };
  });
  writeFileSync(join(state, "recent-files.json"), JSON.stringify(history));
  writeFileSync(
    join(state, "file-workspace.json"),
    JSON.stringify({
      roots: [
        { id: "p", label: "Project", path: root },
        { id: "a", label: "Archive", path: other },
      ],
      windows: {
        main: {
          width: 280,
          height: 220,
          visible: true,
          sort: "name",
          expanded: ["", "images", "docs"].map((relativePath) => ({ rootId: "p", relativePath })),
        },
      },
    }),
  );
  writeFileSync(join(root, "document.md"), "# Project\n\n![図](images/図.png)\n\n`[例](images/図.png)`\n");
}
