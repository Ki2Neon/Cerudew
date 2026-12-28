import { describe, expect, test } from "vitest";
import examples from "../../../crates/cerudew-sheets/src/functions.txt?raw";
import { calculate, functions, projection } from "../../../src/features/table-assist/adapter/grid/api";

describe("spreadsheet catalog in the production WebAssembly module", () => {
  test("each completion example evaluates to the documented result", () => {
    const catalog = new Map(functions().map(fn => [fn.name, fn]));
    let mode = "excel";
    const errors: string[] = [];
    for (const line of examples.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith("#")) { mode = line === "#sheets" ? "google" : "excel"; continue; }
      const [signature, call, want] = line.split("|");
      const name = signature.split("(")[0];
      const fn = catalog.get(name);
      expect(fn?.example).toBe("=" + call);
      catalog.delete(name);
      const text = "<!-- c calc:" + mode + " -->\n\n| A | B | C | D | E | F |\n| - | - | - | - | - | - |\n| 1 | 10 | Red | | | <!-- c =" + call + " --> |\n| 2 | 20 | Blue | | | |\n| 3 | 30 | Red | | | |";
      const { patches } = calculate(text, { kind: "recalculate", volatile: true }, []);
      const output = patches.reverse().reduce((s, p) => s.slice(0, p.from) + p.insert + s.slice(p.to), text);
      const value = projection(output).tables[0].rows[1][5].text;
      const actual = Number(value);
      const matches = value === want ||
        (want === "positive" && actual > 0) ||
        (want === "random" && value !== "" && actual >= 0 && actual < 1) ||
        (value !== "" && want !== "" && Math.abs(actual - Number(want)) <= 1e-6 * Math.max(Math.abs(Number(want)), 1));
      if (!matches) errors.push(call + " = " + value + " (expected " + want + ")");
    }
    expect(errors).toEqual([]);
    expect([...catalog.keys()]).toEqual([]);
  });
});
