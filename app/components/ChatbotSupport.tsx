import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import {
  CHATBOT_ACTIONS,
  type ChatbotActionKey,
} from "../utils/chatbot-actions";

interface ChatMessage {
  id?: string;
  role: "merchant" | "assistant" | "agent" | "system";
  text: string;
  senderName?: string | null;
  createdAt?: string;
  handoff?: boolean;
  actionKey?: ChatbotActionKey | null;
}

interface ApiMessage {
  id?: string;
  role?: string;
  text?: string;
  senderName?: string | null;
  handoff?: boolean;
  actionKey?: string | null;
  createdAt?: string;
}

interface ChatbotResponse {
  answer?: string;
  handoff?: boolean;
  actionKey?: string | null;
  conversationId?: string;
  status?: string;
  delivered?: boolean;
  message?: string;
  messages?: ApiMessage[];
  hasMore?: boolean;
  nextCursor?: string | null;
  error?: string;
}

type ChatSupportStatus =
  | "AI"
  | "WAITING_FOR_AGENT"
  | "ACTIVE_HUMAN_SUPPORT"
  | "CLOSED";

interface ChatbotSupportProps {
  shop: string;
}

const STORAGE_PREFIX = "smart-donate-chat-conversation";

function isChatbotActionKey(value: string): value is ChatbotActionKey {
  return Object.hasOwn(CHATBOT_ACTIONS, value);
}

function isApiChatRole(
  value: string | undefined,
): value is "user" | "assistant" | "agent" | "system" {
  return (
    value === "user" ||
    value === "assistant" ||
    value === "agent" ||
    value === "system"
  );
}

function toSupportStatus(value: string | undefined): ChatSupportStatus {
  return value === "AI" ||
    value === "WAITING_FOR_AGENT" ||
    value === "ACTIVE_HUMAN_SUPPORT" ||
    value === "CLOSED"
    ? value
    : "CLOSED";
}

function toChatMessage(message: ApiMessage): ChatMessage | null {
  if (
    !isApiChatRole(message.role) ||
    typeof message.text !== "string"
  ) {
    return null;
  }

  return {
    id: message.id,
    role:
      message.role === "user"
        ? "merchant"
        : message.role,
    text: message.text,
    senderName: message.senderName,
    createdAt: message.createdAt,
    handoff: message.handoff === true,
    actionKey:
      typeof message.actionKey === "string" &&
      isChatbotActionKey(message.actionKey)
        ? message.actionKey
        : null,
  };
}

function mergeChatMessages(...groups: ChatMessage[][]) {
  const seen = new Set<string>();
  const merged: ChatMessage[] = [];
  for (const group of groups) {
    for (const message of group) {
      if (message.id && seen.has(message.id)) continue;
      if (message.id) seen.add(message.id);
      merged.push(message);
    }
  }
  return merged;
}

async function readChatbotResponse(response: Response): Promise<ChatbotResponse> {
  if (response.redirected) {
    throw new Error(
      "Your admin session may have expired. Refresh the page and try again.",
    );
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      response.status >= 500
        ? `The assistant service is temporarily unavailable (HTTP ${response.status}). Please try again shortly or talk to a human.`
        : "The assistant returned an unexpected response. Refresh the page and try again.",
    );
  }

  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    throw new Error(
      "The assistant returned an unexpected response. Refresh the page and try again.",
    );
  }

  return result as ChatbotResponse;
}

export function ChatbotSupport({ shop }: ChatbotSupportProps) {
  const navigate = useNavigate();
  const storageKey = `${STORAGE_PREFIX}:${shop}`;
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const olderMessagesRef = useRef<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [supportStatus, setSupportStatus] = useState<ChatSupportStatus>("AI");
  const [isSending, setIsSending] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [error, setError] = useState("");
  const handoffInFlight = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const olderScrollPosition = useRef<{ height: number; top: number } | null>(null);

  useEffect(() => {
    const openChat = () => setIsOpen(true);
    window.addEventListener("smart-donate:open-chat", openChat);
    const savedConversationId = window.sessionStorage.getItem(storageKey);
    if (!savedConversationId) {
      return () => window.removeEventListener("smart-donate:open-chat", openChat);
    }

    let active = true;
    setIsLoadingHistory(true);
    fetch(
      `/api/chatbot?conversationId=${encodeURIComponent(savedConversationId)}`,
    )
      .then(async (response) => {
        const result = await readChatbotResponse(response);
        if (response.status === 400 || response.status === 404) {
          window.sessionStorage.removeItem(storageKey);
          setConversationId(null);
          return;
        }
        if (!response.ok) {
          throw new Error(result.error || "Could not load chat history.");
        }
        if (!active) return;

        const restoredMessages = Array.isArray(result.messages)
          ? result.messages
              .map(toChatMessage)
              .filter((entry): entry is ChatMessage => entry !== null)
          : [];
        olderMessagesRef.current = [];
        setHasOlderMessages(result.hasMore === true);
        setHistoryCursor(result.nextCursor || null);
        setConversationId(result.conversationId || savedConversationId);
        setSupportStatus(toSupportStatus(result.status));
        setMessages(restoredMessages);
      })
      .catch((historyError) => {
        if (!active) return;
        setError(
          historyError instanceof Error
            ? historyError.message
            : "Could not load chat history.",
        );
      })
      .finally(() => {
        if (active) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
      window.removeEventListener("smart-donate:open-chat", openChat);
    };
  }, [storageKey]);

  useEffect(() => {
    if (!conversationId || supportStatus === "CLOSED") return;
    const events = new EventSource(
      `/api/chatbot/events?conversationId=${encodeURIComponent(conversationId)}`,
    );
    const refreshHistory = () => {
      fetch(`/api/chatbot?conversationId=${encodeURIComponent(conversationId)}`)
        .then(readChatbotResponse)
        .then((result) => {
          if (!Array.isArray(result.messages)) return;
          setMessages(
            mergeChatMessages(
              olderMessagesRef.current,
              result.messages
                .map(toChatMessage)
                .filter((entry): entry is ChatMessage => entry !== null),
            ),
          );
          if (olderMessagesRef.current.length === 0) {
            setHasOlderMessages(result.hasMore === true);
            setHistoryCursor(result.nextCursor || null);
          }
          setSupportStatus(toSupportStatus(result.status));
        })
        .catch((historyError) => {
          setError(
            historyError instanceof Error
              ? historyError.message
              : "Could not refresh chat history.",
          );
        });
    };
    events.onmessage = refreshHistory;
    const reconciliation = window.setInterval(refreshHistory, 15_000);
    return () => {
      events.close();
      window.clearInterval(reconciliation);
    };
  }, [conversationId, supportStatus]);

  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (historyRef.current) {
      if (olderScrollPosition.current) {
        historyRef.current.scrollTop =
          olderScrollPosition.current.top +
          historyRef.current.scrollHeight - olderScrollPosition.current.height;
        olderScrollPosition.current = null;
        return;
      }
      historyRef.current.scrollTop = historyRef.current.scrollHeight;
    }
  }, [isOpen, messages, isSending]);

  const talkToHuman = async () => {
    if (handoffInFlight.current || isSending || supportStatus !== "AI") return;
    handoffInFlight.current = true;
    setError("");
    setIsSending(true);
    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "human",
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const result = await readChatbotResponse(response);
      if (!response.ok) {
        throw new Error(result.error || "Could not connect to human support.");
      }
      if (
        result.status !== "WAITING_FOR_AGENT" &&
        result.status !== "ACTIVE_HUMAN_SUPPORT"
      ) {
        throw new Error("Support could not be connected. Please try again.");
      }
      setSupportStatus(result.status);
      if (result.conversationId) {
        window.sessionStorage.setItem(storageKey, result.conversationId);
        setConversationId(result.conversationId);
        // The API stores the confirmation in history. Reload it immediately so
        // the customer sees feedback without waiting for SSE reconciliation.
        const historyResponse = await fetch(
          `/api/chatbot?conversationId=${encodeURIComponent(result.conversationId)}`,
        );
        const history = await readChatbotResponse(historyResponse);
        if (!historyResponse.ok) {
          throw new Error(history.error || "Your support request was sent, but the chat could not refresh.");
        }
        if (Array.isArray(history.messages)) {
          setMessages(
            mergeChatMessages(
              olderMessagesRef.current,
              history.messages
                .map(toChatMessage)
                .filter((entry): entry is ChatMessage => entry !== null),
            ),
          );
        }
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not connect to human support.",
      );
    } finally {
      handoffInFlight.current = false;
      setIsSending(false);
    }
  };

  const returnToAI = async () => {
    if (
      isSending ||
      !conversationId ||
      (supportStatus !== "WAITING_FOR_AGENT" &&
        supportStatus !== "ACTIVE_HUMAN_SUPPORT")
    ) {
      return;
    }

    setError("");
    setIsSending(true);
    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ai", conversationId }),
      });
      const result = await readChatbotResponse(response);
      if (!response.ok || result.status !== "AI") {
        throw new Error(result.error || "Could not return to AI support.");
      }
      setSupportStatus("AI");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not return to AI support.",
      );
    } finally {
      setIsSending(false);
    }
  };

  const loadOlderMessages = async () => {
    if (!conversationId || !historyCursor || isLoadingOlder) return;
    setIsLoadingOlder(true);
    try {
      const params = new URLSearchParams({
        conversationId,
        before: historyCursor,
      });
      const response = await fetch(`/api/chatbot?${params.toString()}`);
      const result = await readChatbotResponse(response);
      if (!response.ok || !Array.isArray(result.messages)) {
        throw new Error(result.error || "Could not load older messages.");
      }
      const older = result.messages
        .map(toChatMessage)
        .filter((entry): entry is ChatMessage => entry !== null);
      if (historyRef.current) {
        olderScrollPosition.current = {
          height: historyRef.current.scrollHeight,
          top: historyRef.current.scrollTop,
        };
      }
      olderMessagesRef.current = mergeChatMessages(
        older,
        olderMessagesRef.current,
      );
      setMessages((current) => mergeChatMessages(older, current));
      setHasOlderMessages(result.hasMore === true);
      setHistoryCursor(result.nextCursor || null);
    } catch (historyError) {
      setError(
        historyError instanceof Error
          ? historyError.message
          : "Could not load older messages.",
      );
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const startNewChat = async () => {
    if (
      supportStatus === "WAITING_FOR_AGENT" ||
      supportStatus === "ACTIVE_HUMAN_SUPPORT"
    ) {
      return;
    }
    if (conversationId && supportStatus === "AI") {
      setIsSending(true);
      setError("");
      try {
        const response = await fetch("/api/chatbot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "clear", conversationId }),
        });
        const result = await readChatbotResponse(response);
        if (!response.ok) {
          throw new Error(result.error || "Could not clear this conversation.");
        }
      } catch (clearError) {
        setError(
          clearError instanceof Error
            ? clearError.message
            : "Could not clear this conversation.",
        );
        setIsSending(false);
        return;
      }
      setIsSending(false);
    }

    window.sessionStorage.removeItem(storageKey);
    olderMessagesRef.current = [];
    setConversationId(null);
    setHasOlderMessages(false);
    setHistoryCursor(null);
    setSupportStatus("AI");
    setMessages([]);
    setMessage("");
    setError("");
  };

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const question = message.trim();
    if (
      !question ||
      isSending
    ) return;

    setError("");
    setMessages((current) => [
      ...current,
      { role: "merchant", text: question },
    ]);
    setIsSending(true);

    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: question,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const result = await readChatbotResponse(response);

      if (!response.ok) {
        throw new Error(
          result.error || "The assistant could not answer. Please try again.",
        );
      }
      if (
        result.status === "WAITING_FOR_AGENT" ||
        result.status === "ACTIVE_HUMAN_SUPPORT"
      ) {
        setSupportStatus(result.status);
      }
      if (result.delivered && result.conversationId) {
        setMessage("");
        return;
      }
      if (typeof result.answer !== "string" || !result.answer) {
        throw new Error(
          "The assistant returned an empty response. Please talk to a human.",
        );
      }

      const answer = result.answer;
      const nextConversationId = result.conversationId || conversationId;
      if (nextConversationId) {
        window.sessionStorage.setItem(storageKey, nextConversationId);
        setConversationId(nextConversationId);
      }
      setSupportStatus("AI");
      setMessage("");
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: answer,
          handoff: result.handoff,
          actionKey:
            typeof result.actionKey === "string" &&
            isChatbotActionKey(result.actionKey)
              ? result.actionKey
              : null,
        },
      ]);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The assistant could not answer. Please try again or talk to a human.",
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="smart-donate-chatbot">
      {isOpen && (
        <section
          className="smart-donate-chatbot__panel"
          role="dialog"
          aria-labelledby="smart-donate-chatbot-title"
        >
          <header className="smart-donate-chatbot__header">
            <div>
              <h2 id="smart-donate-chatbot-title">Smart Donate Assistant</h2>
              <p>
                {supportStatus === "WAITING_FOR_AGENT"
                  ? "Waiting for a support agent"
                  : supportStatus === "ACTIVE_HUMAN_SUPPORT"
                    ? "Connected to human support"
                    : supportStatus === "CLOSED"
                      ? "This support conversation is closed"
                      : "Ask about setup, campaigns, subscriptions, and receipts."}
              </p>
            </div>
            <button
              type="button"
              className="smart-donate-chatbot__icon-button"
              aria-label="Close chat"
              onClick={() => setIsOpen(false)}
            >
              ×
            </button>
          </header>

          <div
            ref={historyRef}
            className="smart-donate-chatbot__history"
            role="log"
            aria-live="polite"
            aria-label="Chat history"
          >
            {hasOlderMessages && (
              <button
                type="button"
                className="smart-donate-chatbot__load-older"
                onClick={loadOlderMessages}
                disabled={isLoadingOlder}
              >
                {isLoadingOlder ? "Loading…" : "Load older messages"}
              </button>
            )}
            {isLoadingHistory && (
              <p className="smart-donate-chatbot__status" role="status">
                Loading your chat…
              </p>
            )}
            {messages.every((item) => item.role === "system") && !isLoadingHistory && (
              <p className="smart-donate-chatbot__welcome">
                {supportStatus === "WAITING_FOR_AGENT"
                  ? "Waiting for an agent. You can keep messaging here."
                  : supportStatus === "ACTIVE_HUMAN_SUPPORT"
                    ? "A support agent is here. Continue messaging below."
                    : "Hi! What can I help you with today?"}
              </p>
            )}
            {messages
              .filter((item) => item.role !== "system")
              .map((item, index) => {
              const action = item.actionKey
                ? CHATBOT_ACTIONS[item.actionKey]
                : null;

              return (
                <article
                  key={`${item.role}-${index}`}
                  className={`smart-donate-chatbot__message smart-donate-chatbot__message--${item.role}`}
                >
                  {item.role === "agent" && (
                    <strong className="smart-donate-chatbot__sender">
                      {item.senderName || "Support agent"}
                    </strong>
                  )}
                  <p>{item.text}</p>
                  {action && (
                    <button
                      type="button"
                      className="smart-donate-chatbot__page-action"
                      onClick={() => navigate(action.href)}
                    >
                      Open {action.label} →
                    </button>
                  )}
                </article>
              );
              })}
            {isSending && supportStatus === "AI" && (
              <p className="smart-donate-chatbot__status" role="status">
                Thinking…
              </p>
            )}
          </div>

          {error && (
            <p className="smart-donate-chatbot__error" role="alert">
              {error}
            </p>
          )}

          <form className="smart-donate-chatbot__form" onSubmit={sendMessage}>
            <label
              className="smart-donate-chatbot__visually-hidden"
              htmlFor="smart-donate-chat-question"
            >
              Message
            </label>
            <textarea
              ref={inputRef}
              id="smart-donate-chat-question"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Type your message…"
              disabled={
                isSending ||
                isLoadingHistory ||
                supportStatus === "CLOSED"
              }
            />
            {supportStatus === "AI" && (
              <p className="smart-donate-chatbot__privacy-note">
              Chat history is kept for up to 30 days. Avoid sharing
                private store, order, customer, or donor details.
              </p>
            )}
            <div className="smart-donate-chatbot__form-controls">
              <button
                type="submit"
                className="smart-donate-chatbot__send"
                disabled={
                  !message.trim() ||
                  isSending ||
                  isLoadingHistory ||
                  supportStatus === "CLOSED"
                }
              >
                {isSending ? "Sending…" : "Send"}
              </button>
            </div>
          </form>

          <footer className="smart-donate-chatbot__footer">
            {supportStatus !== "CLOSED" && (
              <button
                type="button"
                className="smart-donate-chatbot__human-button"
                onClick={supportStatus === "AI" ? talkToHuman : returnToAI}
                disabled={isSending}
              >
                {supportStatus === "AI"
                  ? isSending
                    ? "Connecting…"
                    : "Talk to a Human"
                  : "Back to AI assistant"}
              </button>
            )}
            {messages.length > 0 &&
              (supportStatus === "AI" || supportStatus === "CLOSED") && (
                <button
                  type="button"
                  className="smart-donate-chatbot__text-button"
                  onClick={startNewChat}
                  disabled={isSending}
                >
                  New chat
                </button>
              )}
          </footer>
        </section>
      )}

      <button
        type="button"
        className="smart-donate-chatbot__launcher"
        aria-label={
          isOpen ? "Close Smart Donate chat" : "Open Smart Donate chat"
        }
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        {isOpen ? (
          <span aria-hidden="true">×</span>
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="25"
            height="25"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
          </svg>
        )}
      </button>
    </div>
  );
}
