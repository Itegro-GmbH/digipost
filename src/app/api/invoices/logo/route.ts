/**
 * `/api/invoices/logo` (decisions/0079-outgoing-invoices.md's "Logo and customer numbers"): the
 * workspace's company logo printed on invoices, set on "Firmendaten"
 * (`/dashboard/settings/company`). Admin-only like that page (`company_profile.manage`), and
 * always the caller's own resolved workspace, never one from the request.
 *
 * - `GET`: the current logo (the settings preview), `404` when none is set.
 * - `POST`: multipart, one field `file`; PNG or JPEG up to 2 MB, decided by its magic bytes and
 *   the e-invoice library's own check, never by the declared type or name. A route handler, not
 *   a Server Action, because a Server Action's body is capped at 1 MB by default.
 * - `DELETE`: removes the logo for future invoices; issued invoices keep theirs.
 */
import { revalidatePath } from "next/cache";

import { INVOICE_LOGO_MAX_BYTES } from "@/modules/invoicing";
import { PERMISSIONS } from "@/platform/access";
import { workspaceAccess, WorkspaceAccessError } from "@/platform/access/server";
import { getRequestServices } from "@/persistence/composition/request-services";
import { UseCaseError } from "@/persistence/use-cases/errors";
import { INVOICE_ERROR } from "@/persistence/use-cases/invoices-use-cases";

export const dynamic = "force-dynamic";
// The library's logo check loads its renderer once per fresh function.
export const maxDuration = 30;

/** The multipart envelope around a 2 MB file is a few hundred bytes; 64 KiB is ample. */
const MAX_REQUEST_BYTES = INVOICE_LOGO_MAX_BYTES + 64 * 1024;

const LOGO_ERROR_STATUS: ReadonlyMap<string, number> = new Map([
  [INVOICE_ERROR.logoEmpty, 400],
  [INVOICE_ERROR.logoTooLarge, 413],
  [INVOICE_ERROR.logoUnsupportedType, 415],
  [INVOICE_ERROR.logoRejected, 400],
]);

async function resolveWorkspace(): Promise<{ workspaceId: string } | Response> {
  try {
    const access = await workspaceAccess(PERMISSIONS.companyProfileManage);
    return { workspaceId: access.workspace.id };
  } catch (err) {
    if (err instanceof WorkspaceAccessError) return Response.json({ errorCode: err.code }, { status: err.code === "unauthenticated" ? 401 : 403 });
    return Response.json({ errorCode: "unknown" }, { status: 500 });
  }
}

/** Reads the body with a hard byte cap, never trusting `Content-Length` alone (the same reason
 * as `POST /api/documents`): a chunked or lying request is cut off as soon as it crosses it. */
async function readCapped(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(new ArrayBuffer(0));
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel("too_large").catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function GET(): Promise<Response> {
  const resolved = await resolveWorkspace();
  if (resolved instanceof Response) return resolved;
  try {
    const logo = await getRequestServices().invoices.getLogo(resolved.workspaceId);
    if (!logo) return new Response(null, { status: 404 });
    return new Response(new Blob([logo.bytes as BlobPart]), {
      status: 200,
      headers: { "Content-Type": logo.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (err) {
    console.error("[invoicing] logo read failed", err instanceof Error ? err.name : "unknown");
    return Response.json({ errorCode: "unknown" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const resolved = await resolveWorkspace();
  if (resolved instanceof Response) return resolved;

  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_REQUEST_BYTES) return Response.json({ errorCode: INVOICE_ERROR.logoTooLarge }, { status: 413 });
  const body = await readCapped(request);
  if (!body) return Response.json({ errorCode: INVOICE_ERROR.logoTooLarge }, { status: 413 });

  let file: File | null = null;
  try {
    const formData = await new Request(request.url, { method: "POST", headers: request.headers, body: new Blob([body]) }).formData();
    const entry = formData.get("file");
    file = entry instanceof File ? entry : null;
  } catch {
    file = null;
  }
  if (!file) return Response.json({ errorCode: INVOICE_ERROR.logoEmpty }, { status: 400 });

  try {
    const result = await getRequestServices().invoices.setLogo({ workspaceId: resolved.workspaceId, bytes: new Uint8Array(await file.arrayBuffer()) });
    revalidatePath("/dashboard/settings/company");
    return Response.json(result, { status: 200 });
  } catch (err) {
    const status = err instanceof UseCaseError ? LOGO_ERROR_STATUS.get(err.code) : undefined;
    if (err instanceof UseCaseError && status) return Response.json({ errorCode: err.code }, { status });
    console.error("[invoicing] logo upload failed", err instanceof Error ? err.name : "unknown");
    return Response.json({ errorCode: "unknown" }, { status: 500 });
  }
}

export async function DELETE(): Promise<Response> {
  const resolved = await resolveWorkspace();
  if (resolved instanceof Response) return resolved;
  try {
    await getRequestServices().invoices.removeLogo(resolved.workspaceId);
    revalidatePath("/dashboard/settings/company");
    return new Response(null, { status: 204 });
  } catch (err) {
    console.error("[invoicing] logo removal failed", err instanceof Error ? err.name : "unknown");
    return Response.json({ errorCode: "unknown" }, { status: 500 });
  }
}
