import { requirePagePermission } from "@/lib/page-auth";
import { prisma } from "@/lib/db";
import { CustomerImportClient } from "@/components/customers/customer-import-client";

export const dynamic = "force-dynamic";

export default async function CustomerImportPage() {
  await requirePagePermission("customers.import");
  const recent = await prisma.customerImport.findMany({
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, kind: true, fileName: true, createdAt: true, summary: true },
  });
  return (
    <CustomerImportClient
      recent={recent.map((r) => ({
        id: r.id,
        kind: r.kind,
        fileName: r.fileName,
        at: r.createdAt.toISOString(),
        summary: r.summary as Record<string, unknown>,
      }))}
    />
  );
}
