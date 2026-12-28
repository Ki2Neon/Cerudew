import type { PageChromeRegionConfig } from "../../../src/domain/preview";

export function pageFooter(page = "{{page}}", total = "{{total}}"): PageChromeRegionConfig {
  const variable = (key: string, value: string) =>
    '<span class="cerudew-variable" data-cerudew-variable="' + key + '" data-cerudew-field="' + key + '">' + value + '</span>';
  return { role: "footer", side: "both", html: variable("page", page) + "/" + variable("total", total) };
}
