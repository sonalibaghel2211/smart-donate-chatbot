import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import {
  CHATBOT_ACTIONS,
  type ChatbotActionKey,
} from "../utils/chatbot-actions";

interface ChatMessage {
  role: "merchant" | "assistant";
  text: string;
  handoff?: boolean;
  actionKey?: ChatbotActionKey | null;
}

interface ApiMessage {
  role?: string;
  text?: string;
  handoff?: boolean;
  actionKey?: string | null;
}

interface ChatbotResponse {
  answer?: string;
  handoff?: boolean;
  actionKey?: string | null;
  conversationId?: string;
  messages?: ApiMessage[];
  error?: string;
}

interface ChatbotSupportProps {
  shop: string;
}

const STORAGE_PREFIX = "smart-donate-chat-conversation";

function isChatbotActionKey(value: string): value is ChatbotActionKey {
  return Object.hasOwn(CHATBOT_ACTIONS, value);
}

function toChatMessage(message: ApiMessage): ChatMessage | null {
  if (
    (message.role !== "user" && message.role !== "assistant") ||
    typeof message.text !== "string"
  ) {
    return null;
  }

  return {
    role: message.role === "user" ? "merchant" : "assistant",
    text: message.text,
    handoff: message.handoff === true,
    actionKey:
      typeof message.actionKey === "string" &&
      isChatbotActionKey(message.actionKey)
        ? message.actionKey
        : null,
  };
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
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [consented, setConsented] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tawkApi = (window.Tawk_API ??= {});
    tawkApi.onLoad = () => window.Tawk_API?.hideWidget?.();

    if (!document.querySelector('script[src*="embed.tawk.to"]')) {
      window.Tawk_LoadStart = new Date();
      const script = document.createElement("script");
      script.async = true;
      script.src = "https://embed.tawk.to/6a338def4564841d41902e49/1jrcm4sug";
      script.charset = "UTF-8";
      script.crossOrigin = "anonymous";
      document.body.appendChild(script);
    } else {
      tawkApi.hideWidget?.();
    }

    const savedConversationId = window.sessionStorage.getItem(storageKey);
    if (!savedConversationId) return;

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
        setConversationId(result.conversationId || savedConversationId);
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
    };
  }, [storageKey]);

  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (historyRef.current) {
      historyRef.current.scrollTop = historyRef.current.scrollHeight;
    }
  }, [isOpen, messages, isSending]);

  const talkToHuman = () => {
    if (window.Tawk_API?.maximize) {
      setError("");
      window.Tawk_API.maximize();
      return;
    }
    setError(
      "Live chat is still loading. You can email appsupport@galaxyweblinks.com.",
    );
  };

  const startNewChat = async () => {
    if (conversationId) {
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
    setConversationId(null);
    setMessages([]);
    setMessage("");
    setError("");
  };

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const question = message.trim();
    if (!question || !consented || isSending) return;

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
              <p>Ask about setup, campaigns, subscriptions, and receipts.</p>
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

          <div className="smart-donate-chatbot__privacy">
            Your question and up to 12 recent messages are sent to Google
            Gemini. Chat history is stored for up to 30 days. Google may use
            free-tier prompts to improve its products. Do not enter shop, order,
            customer, or donor details; automated detection cannot catch every
            private detail.
          </div>

          <div
            ref={historyRef}
            className="smart-donate-chatbot__history"
            role="log"
            aria-live="polite"
            aria-label="Chat history"
          >
            {isLoadingHistory && (
              <p className="smart-donate-chatbot__status" role="status">
                Loading your chat…
              </p>
            )}
            {messages.length === 0 && !isLoadingHistory && (
              <p className="smart-donate-chatbot__welcome">
                Hi! I can help with Smart Donate features and setup. What would
                you like to know?
              </p>
            )}
            {messages.map((item, index) => {
              const action = item.actionKey
                ? CHATBOT_ACTIONS[item.actionKey]
                : null;

              return (
                <article
                  key={`${item.role}-${index}`}
                  className={`smart-donate-chatbot__message smart-donate-chatbot__message--${item.role}`}
                >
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
                  {item.handoff && (
                    <button
                      type="button"
                      className="smart-donate-chatbot__human-button"
                      onClick={talkToHuman}
                    >
                      Talk to a human
                    </button>
                  )}
                </article>
              );
            })}
            {isSending && (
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
            <label htmlFor="smart-donate-chat-question">Your question</label>
            <textarea
              ref={inputRef}
              id="smart-donate-chat-question"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Type a message…"
              disabled={isSending || isLoadingHistory}
            />
            <div className="smart-donate-chatbot__form-controls">
              <span>{message.length}/1000</span>
              <button
                type="submit"
                className="smart-donate-chatbot__send"
                disabled={
                  !consented || !message.trim() || isSending || isLoadingHistory
                }
              >
                {isSending ? "Sending…" : "Send"}
              </button>
            </div>
            <label className="smart-donate-chatbot__consent">
              <input
                type="checkbox"
                checked={consented}
                onChange={(event) => setConsented(event.target.checked)}
              />
              <span>
                I understand that my question and recent chat messages are sent
                to Google Gemini, Google may use free-tier prompts to improve
                its products, and Smart Donate stores chat history for up to 30
                days. I will not include private shop, order, customer, or donor
                information.
              </span>
            </label>
          </form>

          <footer className="smart-donate-chatbot__footer">
            <button
              type="button"
              className="smart-donate-chatbot__human-button"
              onClick={talkToHuman}
            >
              Talk to a human
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                className="smart-donate-chatbot__text-button"
                onClick={startNewChat}
                disabled={isSending}
              >
                New chat
              </button>
            )}
            <a href="mailto:appsupport@galaxyweblinks.com">Email support</a>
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
