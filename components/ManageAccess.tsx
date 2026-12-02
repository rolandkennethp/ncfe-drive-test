"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import ShareDialog from "@/components/ShareDialog";

/** "Manage access" button for the document page. */
export default function ManageAccess({ fileId, name, fullWidth = false }: { fileId: string; name: string; fullWidth?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}
        className={`flex items-center justify-center gap-1 rounded-md border border-line bg-white font-medium text-gray-700 hover:bg-gray-50 ${
          fullWidth ? "mt-2 w-full rounded-lg px-4 py-2.5 text-sm" : "px-2.5 py-1.5"}`}>
        <Users size={fullWidth ? 14 : 12} /> Manage access
      </button>
      {open && <ShareDialog fileId={fileId} fileName={name} onClose={() => setOpen(false)} />}
    </>
  );
}
