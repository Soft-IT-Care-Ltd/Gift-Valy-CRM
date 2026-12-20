import { NextResponse } from "next/server";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { readTableFile, XlsxError } from "@/lib/xlsx-read";
import {
  importCourierExport,
  importOrderSheet,
  ImportError,
} from "@/lib/customer-import";

// Customers — upload the old Google order sheet (downloaded as .xlsx, every
// tab, or one CSV per tab) or a Steadfast consignment export. dryRun=1 reads the file and returns
// the counts without writing; the page shows them and asks to confirm.
const MAX_BYTES = 25 * 1024 * 1024;

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const session = await requirePermission("customers.import");
    const form = await req.formData();
    const files = form.getAll("file").filter((f): f is File => f instanceof File);
    const kind = String(form.get("kind") ?? "");
    const dryRun = String(form.get("dryRun") ?? "1") !== "0";
    if (!files.length) throw new AuthzError(400, "No file provided");
    if (kind !== "sheet" && kind !== "courier") throw new AuthzError(400, "Unknown import kind");
    // The order sheet may come as one .xlsx or as one CSV per tab, picked
    // together so they import as one sheet (each import replaces the last).
    if (kind === "courier" && files.length > 1) {
      throw new AuthzError(400, "Upload one courier file at a time");
    }
    if (files.length > 20) throw new AuthzError(400, "Pick 20 files or fewer");
    const total = files.reduce((n, f) => n + f.size, 0);
    if (total > MAX_BYTES) throw new AuthzError(400, "Files must be 25MB or smaller in total");
    for (const f of files) {
      if (!/\.(xlsx|csv)$/i.test(f.name)) {
        throw new AuthzError(400, "Upload .xlsx (Excel) or .csv files");
      }
    }

    const sheets = [];
    for (const f of files) {
      try {
        sheets.push(...readTableFile(f.name, Buffer.from(await f.arrayBuffer())));
      } catch (e) {
        if (e instanceof XlsxError) {
          throw new AuthzError(400, `Couldn't read ${f.name}: ${e.message}`);
        }
        throw e;
      }
    }
    const fileName = files.map((f) => f.name).join(", ").slice(0, 250);

    const opts = { fileName, userId: session.user.id, dryRun };
    try {
      const summary =
        kind === "sheet"
          ? await importOrderSheet(sheets, opts)
          : await importCourierExport(sheets, opts);
      return NextResponse.json({ dryRun, summary });
    } catch (e) {
      if (e instanceof ImportError) throw new AuthzError(400, e.message);
      throw e;
    }
  } catch (e) {
    return apiError(e);
  }
}
