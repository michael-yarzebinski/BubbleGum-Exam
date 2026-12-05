import { generateText } from "ai";
import { modelId } from "@/lib/agent";
import type { FileRecord } from "@/lib/db";

const sampleRows = 30;

export async function describeSpreadsheet(file: FileRecord) {
  const sample = file.sheets
    .map((sheet) => {
      const lines = sheet.rows.slice(0, sampleRows).map((row) =>
        sheet.columns.map((column) => row[column] ?? "").join(" | "),
      );
      const extra =
        sheet.rows.length > sampleRows
          ? `${sheet.rows.length - sampleRows} more rows are not shown.`
          : "";
      return [
        `Sheet "${sheet.name}", ${sheet.rows.length} data rows. Columns: ${sheet.columns.join(", ")}`,
        ...lines,
        extra,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  const result = await generateText({
    model: modelId,
    prompt: `Describe this spreadsheet in fewer than 15 words. Reply with one short phrase and nothing else. Do not repeat the file name. Use only the columns and sample values.

File: ${file.filename}

${sample}`,
  });
  const text = result.text.replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Could not describe that file.");
  return text.split(" ").slice(0, 14).join(" ").replace(/[.,;:]+$/, "");
}
