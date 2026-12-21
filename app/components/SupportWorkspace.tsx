import { useEffect, useState } from "react";

export function SupportWorkspace({ conversationId }: { conversationId: string }) {
  const [priority, setPriority] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setPriority(null);
    setError("");
    fetch(`/api/support/workspace?conversationId=${encodeURIComponent(conversationId)}`)
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<{ conversation: { priority: string } }>;
      })
      .then(result => { if (active) setPriority(result.conversation.priority); })
      .catch(() => { if (active) setError("Could not load priority."); });
    return () => { active = false; };
  }, [conversationId]);

  const changePriority = async (next: string) => {
    if (busy || !priority) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/support/workspace", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "priority", conversationId, priority: next }),
      });
      if (!response.ok) throw new Error();
      setPriority(next);
    } catch { setError("Could not update priority. Please try again."); }
    finally { setBusy(false); }
  };

  return <section className="support-workspace" aria-label="Agent tools">
    <h3>Agent tools</h3>
    <details><summary>Priority and alerts</summary>
      <div className="support-workspace__panel">
        <label>Conversation priority
          <select disabled={busy || priority === null} value={priority ?? "NORMAL"}
            onChange={event => void changePriority(event.target.value)}>
            {["URGENT", "HIGH", "NORMAL", "LOW"].map(p => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}
          </select>
        </label>
        <p>Choose Urgent for outages, High for blocked work, Normal for usual questions, or Low for minor requests. High and Urgent notify eligible agents.</p>
      </div>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}
