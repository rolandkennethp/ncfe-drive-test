"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Trash2, UserPlus, Users, X } from "lucide-react";

type Person = {
  id: string; type: string; email: string; name: string; role: string;
  isOwner: boolean; isYou: boolean; fromFolder: boolean; canChange: boolean;
};
type AccessData = { file: { name: string }; canShare: boolean; people: Person[] };

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner", writer: "Editor", commenter: "Commenter", reader: "Viewer", fileOrganizer: "Content manager", organizer: "Manager",
};

/**
 * Popup to share ONE file with specific people (Viewer or Editor) and manage that access.
 * Sharing one file never gives access to the shared folder or other files.
 */
export default function ShareDialog({ fileId, fileName, justCreated = false, onClose }: {
  fileId: string; fileName: string; justCreated?: boolean; onClose: () => void;
}) {
  const [data, setData] = useState<AccessData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("reader");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const url = `/api/files/${encodeURIComponent(fileId)}/access`;

  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, j };
  }, [url]);

  const refresh = useCallback(async () => {
    const { ok, j } = await load();
    if (ok) { setData(j); setLoadError(""); } else setLoadError(j.error ?? "Could not load who has access.");
  }, [load]);

  useEffect(() => {
    let active = true;
    load().then(({ ok, j }) => {
      if (!active) return;
      if (ok) setData(j); else setLoadError(j.error ?? "Could not load who has access.");
    });
    return () => { active = false; };
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function send(method: string, body?: object, query = "") {
    setBusy(true);
    setMessage(null);
    const r = await fetch(url + query, {
      method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r || !r.ok) { setMessage({ tone: "error", text: j.error ?? "Something went wrong. Try again." }); return false; }
    await refresh();
    return true;
  }

  async function share(e: React.FormEvent) {
    e.preventDefault();
    const target = email.trim();
    if (!target || busy) return;
    if (await send("POST", { email: target, role, notify })) {
      setMessage({ tone: "ok", text: `Shared with ${target} as ${ROLE_LABEL[role]}. They can open this file only.` });
      setEmail("");
    }
  }

  async function changeRole(p: Person, newRole: string) {
    if (await send("PATCH", { permissionId: p.id, role: newRole }))
      setMessage({ tone: "ok", text: `${p.email} is now ${ROLE_LABEL[newRole]}.` });
  }

  async function remove(p: Person) {
    if (!window.confirm(`Remove ${p.email}'s access to this file?`)) return;
    if (await send("DELETE", undefined, `?permissionId=${encodeURIComponent(p.id)}`))
      setMessage({ tone: "ok", text: `Removed ${p.email}.` });
  }

  const canShare = data?.canShare ?? false;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 md:items-center md:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Share file" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-white shadow-xl md:max-w-lg md:rounded-2xl">

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3 md:px-5">
          <div className="min-w-0">
            <p className="text-[10px] font-medium tracking-[0.2em] text-gray-500">{justCreated ? "FILE CREATED" : "MANAGE ACCESS"}</p>
            <h2 className="mt-0.5 text-sm font-semibold text-gray-900">{justCreated ? "Share this file?" : "Who can open this file"}</h2>
            <p className="mt-0.5 break-words text-xs text-gray-500">{data?.file.name ?? fileName}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="shrink-0 rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <X size={17} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-xs md:px-5">
          {/* Add a person */}
          {(!data || canShare) && (
            <form onSubmit={share} className="rounded-lg border border-line p-3">
              <p className="flex items-center gap-1.5 font-semibold text-gray-800"><UserPlus size={13} /> Give one person access to this file only</p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@ncfe.ac.in"
                  disabled={busy || !data} className="min-w-0 flex-1 rounded-md border border-line px-2.5 py-2 text-sm outline-none focus:border-brand" />
                <select value={role} onChange={(e) => setRole(e.target.value)} disabled={busy || !data}
                  className="rounded-md border border-line bg-white px-2 py-2 text-sm">
                  <option value="reader">Viewer</option>
                  <option value="writer">Editor</option>
                </select>
              </div>
              <label className="mt-2 flex items-center gap-1.5 text-gray-600">
                <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} disabled={busy} />
                Send them an email with the link
              </label>
              <div className="mt-2 flex justify-end">
                <button type="submit" disabled={busy || !email.trim() || !data}
                  className="flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                  {busy && <Loader2 size={12} className="animate-spin" />} Share
                </button>
              </div>
              <p className="mt-2 text-[11px] text-gray-500">They will see this file only — not the shared folder or any other file.</p>
            </form>
          )}

          {data && !canShare && (
            <p className="rounded-lg border border-line bg-gray-50 p-3 text-gray-600">
              You can see who has access, but only the file&apos;s owner (or editors, if the owner allows it) can share it.
            </p>
          )}

          {message && (
            <p className={`mt-3 flex items-start gap-1.5 rounded-lg border p-2.5 ${message.tone === "ok" ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>
              {message.tone === "error" && <AlertTriangle size={13} className="mt-0.5 shrink-0" />} {message.text}
            </p>
          )}

          {/* People with access */}
          <p className="mt-4 flex items-center gap-1.5 font-semibold text-gray-800"><Users size={13} /> People with access</p>
          {loadError && <p className="mt-2 text-red-700">{loadError}</p>}
          {!data && !loadError && <p className="mt-2 flex items-center gap-1.5 text-gray-500"><Loader2 size={12} className="animate-spin" /> Loading…</p>}
          {data && (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {data.people.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-800">{p.name || p.email}{p.isYou && <span className="font-normal text-gray-500"> (you)</span>}</p>
                    {p.name && <p className="truncate text-[11px] text-gray-500">{p.email}</p>}
                    {p.fromFolder && <p className="text-[11px] text-gray-500">Has access through the shared folder</p>}
                  </div>
                  {p.canChange && (p.role === "reader" || p.role === "writer") ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <select value={p.role} onChange={(e) => changeRole(p, e.target.value)} disabled={busy}
                        className="rounded-md border border-line bg-white px-1.5 py-1 text-[11px]">
                        <option value="reader">Viewer</option>
                        <option value="writer">Editor</option>
                      </select>
                      <button onClick={() => remove(p)} disabled={busy} aria-label={`Remove ${p.email}`}
                        className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                    </div>
                  ) : p.canChange ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-[11px] text-gray-600">{ROLE_LABEL[p.role] ?? p.role}</span>
                      <button onClick={() => remove(p)} disabled={busy} aria-label={`Remove ${p.email}`}
                        className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                    </div>
                  ) : (
                    <span className="shrink-0 text-[11px] text-gray-600">{ROLE_LABEL[p.role] ?? p.role}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end border-t border-line px-4 py-3 md:px-5">
          <button onClick={onClose} className="rounded-lg border border-line px-3 py-1.5 text-xs">{justCreated ? "Skip / Done" : "Close"}</button>
        </div>
      </div>
    </div>
  );
}
