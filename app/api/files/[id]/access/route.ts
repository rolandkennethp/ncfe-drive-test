// /api/files/<fileId>/access — who can open ONE file, and sharing it with specific people.
//   GET                                  → list people with access
//   POST   { email, role, notify }       → share the file with one person (Viewer or Editor)
//   PATCH  { permissionId, role }        → change a person's role
//   DELETE ?permissionId=…               → remove a person's access to this file
// Sharing a single file gives access to THAT FILE ONLY, never to the shared folder.
// Access that comes from the shared folder can't be removed per file (Google Drive limitation).
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { DOC_MIME, SHEET_MIME, drive, explainError, getGoogleAccessToken } from "@/lib/google";

type Ctx = { params: Promise<{ id: string }> };
type Role = "reader" | "commenter" | "writer" | "owner" | "fileOrganizer" | "organizer";
type GPermission = {
  id: string; type: string; role: Role; emailAddress?: string; displayName?: string; domain?: string;
  permissionDetails?: { inherited?: boolean }[];
};

const ROLE_RANK: Record<string, number> = { reader: 1, commenter: 2, writer: 3, fileOrganizer: 4, organizer: 5, owner: 6 };
const ALLOWED_ROLES = ["reader", "writer"]; // Viewer, Editor

/* ---------- shared checks ---------- */

async function verify(req: Request, id: string) {
  const token = await getGoogleAccessToken(req);
  if (!token) return { error: res(401, "Connect Google Drive first.") };
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!folderId) return { error: res(500, "GOOGLE_DRIVE_FOLDER_ID is missing.") };
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return { error: res(400, "Invalid file ID.") };

  const metaRes = await drive(`files/${id}?fields=id,name,mimeType,parents,trashed,capabilities(canShare)&supportsAllDrives=true`, token);
  if (!metaRes.ok) { const e = await explainError(metaRes, "file"); return { error: res(e.status, e.error) }; }
  const meta = await metaRes.json();
  if (meta.mimeType !== DOC_MIME && meta.mimeType !== SHEET_MIME) return { error: res(400, "Only Google Docs and Sheets are supported.") };
  if (meta.trashed || !(meta.parents ?? []).includes(folderId))
    return { error: res(403, "This file is not in the shared NCFE folder.") };

  return { token, folderId, meta: meta as { id: string; name: string; capabilities?: { canShare?: boolean } } };
}

function res(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Shows Google's own reason when sharing is refused (e.g. Workspace blocks outside sharing). */
async function googleError(r: Response, fallback: string) {
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) return res(401, "Your Google session has expired. Disconnect and connect again.");
  if (r.status === 429) return res(429, "Google is rate-limiting requests. Wait a minute and try again.");
  const msg: string = body?.error?.message ?? "";
  return res(r.status, msg ? `${fallback} Google says: ${msg}` : fallback);
}

const PERM_FIELDS = "permissions(id,type,role,emailAddress,displayName,domain,permissionDetails(inherited))";

async function listPermissions(path: string, token: string): Promise<GPermission[] | null> {
  const r = await drive(`files/${path}/permissions?supportsAllDrives=true&fields=${encodeURIComponent(PERM_FIELDS)}`, token);
  return r.ok ? ((await r.json()).permissions ?? []) : null;
}

/** Is this permission coming from the shared folder (so it can't be removed for one file)? */
function fromFolder(p: GPermission, folderPerms: GPermission[] | null) {
  const detail = p.permissionDetails?.find((d) => d.inherited !== undefined);
  if (detail) return !!detail.inherited;
  if (!folderPerms) return false;
  return folderPerms.some((f) =>
    f.type === p.type && (f.emailAddress ?? f.domain ?? "") === (p.emailAddress ?? p.domain ?? "") &&
    (ROLE_RANK[f.role] ?? 0) >= (ROLE_RANK[p.role] ?? 0));
}

/* ---------- GET: list ---------- */

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const v = await verify(req, id);
  if ("error" in v) return v.error;

  const [perms, folderPerms, session] = await Promise.all([
    listPermissions(id, v.token), listPermissions(v.folderId, v.token), auth(),
  ]);
  if (!perms) return res(403, "You can't see who has access to this file.");
  const me = session?.user?.email?.toLowerCase();

  const people = perms
    .filter((p) => p.type !== "deleted")
    .map((p) => {
      const isOwner = p.role === "owner";
      const inherited = !isOwner && fromFolder(p, folderPerms);
      const isYou = !!me && p.emailAddress?.toLowerCase() === me;
      return {
        id: p.id,
        type: p.type,                                   // user, group, domain, anyone
        email: p.emailAddress ?? (p.type === "domain" ? `Anyone at ${p.domain}` : p.type === "anyone" ? "Anyone with the link" : ""),
        name: p.displayName ?? "",
        role: p.role,
        isOwner,
        isYou,
        fromFolder: inherited,                          // has access through the shared folder
        canChange: !!v.meta.capabilities?.canShare && !isOwner && !inherited && !isYou,
      };
    })
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || Number(b.fromFolder) - Number(a.fromFolder));

  return NextResponse.json({ file: { id: v.meta.id, name: v.meta.name }, canShare: !!v.meta.capabilities?.canShare, people });
}

/* ---------- POST: share with one person ---------- */

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const v = await verify(req, id);
  if ("error" in v) return v.error;
  if (!v.meta.capabilities?.canShare) return res(403, "You don't have permission to share this file. Ask its owner.");

  const body = await req.json().catch(() => ({}));
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = typeof body.role === "string" ? body.role : "";
  const notify = body.notify !== false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res(400, "Enter a valid email address.");
  if (!ALLOWED_ROLES.includes(role)) return res(400, "Choose Viewer or Editor.");

  const r = await drive(
    `files/${id}/permissions?supportsAllDrives=true&sendNotificationEmail=${notify}&fields=id`,
    v.token,
    { method: "POST", body: JSON.stringify({ type: "user", role, emailAddress: email }) },
  );
  if (!r.ok) return googleError(r, `Could not share with ${email}.`);
  return NextResponse.json({ ok: true }, { status: 201 });
}

/* ---------- PATCH: change role / DELETE: remove ---------- */

async function changeable(v: { token: string; folderId: string }, id: string, permissionId: string) {
  const [perms, folderPerms, session] = await Promise.all([
    listPermissions(id, v.token), listPermissions(v.folderId, v.token), auth(),
  ]);
  const p = perms?.find((x) => x.id === permissionId);
  if (!p) return res(404, "That person no longer has access. Refresh the list.");
  if (p.role === "owner") return res(400, "The owner's access can't be changed here.");
  if (fromFolder(p, folderPerms)) return res(400, "This person has access through the shared folder, so it can't be changed for one file.");
  if (session?.user?.email && p.emailAddress?.toLowerCase() === session.user.email.toLowerCase())
    return res(400, "You can't change your own access here.");
  return null;
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const v = await verify(req, id);
  if ("error" in v) return v.error;
  if (!v.meta.capabilities?.canShare) return res(403, "You don't have permission to change access to this file.");

  const body = await req.json().catch(() => ({}));
  const permissionId = typeof body.permissionId === "string" ? body.permissionId : "";
  if (!ALLOWED_ROLES.includes(body.role)) return res(400, "Choose Viewer or Editor.");
  const blocked = await changeable(v, id, permissionId);
  if (blocked) return blocked;

  const r = await drive(`files/${id}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true&fields=id`, v.token,
    { method: "PATCH", body: JSON.stringify({ role: body.role }) });
  if (!r.ok) return googleError(r, "Could not change the access.");
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  const v = await verify(req, id);
  if ("error" in v) return v.error;
  if (!v.meta.capabilities?.canShare) return res(403, "You don't have permission to change access to this file.");

  const permissionId = new URL(req.url).searchParams.get("permissionId") ?? "";
  const blocked = await changeable(v, id, permissionId);
  if (blocked) return blocked;

  const r = await drive(`files/${id}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`, v.token, { method: "DELETE" });
  if (!r.ok && r.status !== 204) return googleError(r, "Could not remove the access.");
  return NextResponse.json({ ok: true });
}
