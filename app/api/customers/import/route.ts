import { NextResponse } from "next/server";
import { requirePermission, apiError, AuthzError } from "@/lib/authz";
import { readTableFile, XlsxError } from "@/lib/xlsx-read";
import {
  importCourierExport,
  importOrderSheet,
  ImportError,
} from "@/lib/customer-import";

// Customers — upload the old Google order sheet (downloaded as .xlsx, every
// tab) or a Steadfast consignment export. dryRun=1 reads the file and returns
// the counts without writing; the page shows them and asks to confirm.
const MAX_BYTES = 25 * 1024 * 1024;

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const session = await requirePermission("customers.import");
    const form = await req.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") ?? "");
    const dryRun = String(form.get("dryRun") ?? "1") !== "0";
    if (!(file instanceof File)) throw new AuthzError(400, "No file provided");
    if (kind !== "sheet" && kind !== "courier") throw new AuthzError(400, "Unknown import kind");
    if (file.size > MAX_BYTES) throw new AuthzError(400, "File must be 25MB or smaller");
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      throw new AuthzError(400, "Upload an .xlsx (Excel) or .csv file");
    }

    let sheets;
    try {
      sheets = readTableFile(file.name, Buffer.from(await file.arrayBuffer()));
    } catch (e) {
      if (e instanceof XlsxError) throw new AuthzError(400, `Couldn't read the file: ${e.message}`);
      throw e;
    }

    const opts = { fileName: file.name, userId: session.user.id, dryRun };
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
