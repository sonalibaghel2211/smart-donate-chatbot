import { useEffect, useState } from "react";
import { correctReply } from "../utils/grammar";

const CHECK_DELAY_MS = 600;

interface DraftReply {
  title: string;
  text: string;
}

interface Correction {
  /** The reply this corrects. It is out of date once the agent edits it. */
  original: string;
  text: string;
}

interface SupportReplyAssistProps {
  conversationId: string;
  /** Changes when the customer writes, so new drafts are loaded. */
  lastCustomerMessageId: string | null;
  reply: string;
  onReplyChange: (reply: string) => void;
}

/** Draft replies and whole-reply corrections. Neither uses AI. */
export function SupportReplyAssist({
  conversationId,
  lastCustomerMessageId,
  reply,
  onReplyChange,
}: SupportReplyAssistProps) {
  const [drafts, setDrafts] = useState<DraftReply[]>([]);
  const [correction, setCorrection] = useState<Correction | null>(null);
  /** A correction the agent turned down. Not offered again. */
  const [declined, setDeclined] = useState("");
  const [correctionFailed, setCorrectionFailed] = useState(false);

  useEffect(() => {
    setDrafts([]);
    if (!lastCustomerMessageId) return;
    const controller = new AbortController();
    fetch(
      `/api/support/suggestions?conversationId=${encodeURIComponent(conversationId)}`,
      { signal: controller.signal },
    )
      .then((response) => (response.ok ? response.json() : { drafts: [] }))
      .then((result: { drafts: DraftReply[] }) => setDrafts(result.drafts))
      // Drafts are optional, so the agent can simply keep typing.
      .catch(() => {});
    return () => controller.abort();
  }, [conversationId, lastCustomerMessageId]);

  useEffect(() => {
    const original = reply.trim();
    if (!original) return;
    let active = true;
    const timer = window.setTimeout(() => {
      correctReply(original)
        .then((text) => {
          if (!active) return;
          setCorrection({ original, text });
          setCorrectionFailed(false);
        })
        .catch((error) => {
          console.error("[support] Reply correction failed:", error);
          if (active) setCorrectionFailed(true);
        });
    }, CHECK_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [reply]);

  const showCorrection =
    correction !== null &&
    correction.original === reply.trim() &&
    correction.text !== correction.original &&
    correction.text !== declined;

  return (
    <div className="support-assist">
      {drafts.length > 0 && (
        <div className="support-assist__row" role="group" aria-label="Draft replies">
          <span>Draft replies</span>
          {drafts.map((draft) => (
            <button
              type="button"
              key={draft.title}
              title={draft.text}
              onClick={() =>
                onReplyChange(
                  reply.trim() ? `${reply.trimEnd()}\n\n${draft.text}` : draft.text,
                )
              }
            >
              {draft.title}
            </button>
          ))}
        </div>
      )}
      {showCorrection && (
        <div
          className="support-correction"
          role="group"
          aria-label="Suggested correction"
        >
          <p className="support-correction__text" role="status">
            {correction.text}
          </p>
          <div className="support-assist__row">
            <button
              type="button"
              className="support-correction__use"
              onClick={() => onReplyChange(correction.text)}
            >
              Use this
            </button>
            <button type="button" onClick={() => setDeclined(correction.text)}>
              Keep mine
            </button>
          </div>
        </div>
      )}
      {correctionFailed && (
        <p className="support-muted">
          Corrections aren’t available right now. You can still send your reply.
        </p>
      )}
    </div>
  );
}
