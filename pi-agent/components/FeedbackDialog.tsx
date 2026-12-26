"use client";

import { useState, type FormEvent } from "react";
import { FEEDBACK_CATEGORIES, FEEDBACK_MESSAGE_MAX_LENGTH, feedbackValidationError, type FeedbackInput } from "@/lib/feedback-contract";
import { AppDialog } from "./ui/AppDialog";
import { AppIcon } from "./AppIcon";
import styles from "./FeedbackDialog.module.css";

export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [category, setCategory] = useState<FeedbackInput["category"]>("程序报错");
  const [message, setMessage] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  function resetStatus() {
    setError("");
    setCopied(false);
  }

  function close() {
    setMessage("");
    setContactEmail("");
    setRecipient("");
    resetStatus();
    onClose();
  }

  const draft = [
    recipient.trim() && "收件人　" + recipient.trim(),
    "【" + category + "】",
    message.trim(),
    contactEmail.trim() && "联系邮箱　" + contactEmail.trim(),
  ].filter(Boolean).join("\n");

  async function copyDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    resetStatus();
    const validation = feedbackValidationError({ id: crypto.randomUUID(), category, message, contactEmail });
    if (validation) { setError(validation); return; }
    setBusy(true);
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      setError("无法访问剪贴板，请手动复制预览内容。");
    } finally {
      setBusy(false);
    }
  }

  return <AppDialog open={open} title="意见反馈" onClose={close} closeBlocked={busy} style={{ maxWidth: 540 }}>
    <header className={styles.header}>
      <div><h2>意见反馈</h2><p>在本机整理反馈，检查后再自行分享。</p></div>
      <button type="button" onClick={close} disabled={busy} aria-label="关闭意见反馈"><AppIcon name="close" size={18} /></button>
    </header>
    <form onSubmit={copyDraft} onChange={resetStatus} className={styles.form} autoComplete="off">
      <fieldset disabled={busy}>
        <label htmlFor="feedback-category">反馈类型</label>
        <select id="feedback-category" value={category} onChange={event => setCategory(event.target.value as FeedbackInput["category"])}>
          {FEEDBACK_CATEGORIES.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <label htmlFor="feedback-message">问题描述</label>
        <textarea id="feedback-message" value={message} onChange={event => setMessage(event.target.value)}
          required minLength={5} maxLength={FEEDBACK_MESSAGE_MAX_LENGTH} rows={5}
          placeholder="请说明操作步骤、预期结果和实际情况。" />
        <p className={styles.counter}>{message.length} / {FEEDBACK_MESSAGE_MAX_LENGTH}</p>
        <label htmlFor="feedback-recipient">收件邮箱 <span>选填</span></label>
        <input id="feedback-recipient" type="email" value={recipient} maxLength={254} autoComplete="off"
          onChange={event => setRecipient(event.target.value)} placeholder="自行填写收件地址" />
        <label htmlFor="feedback-email">你的联系邮箱 <span>选填</span></label>
        <input id="feedback-email" type="email" value={contactEmail} maxLength={254} autoComplete="off"
          onChange={event => setContactEmail(event.target.value)} placeholder="需要对方回复时再填写" />
        <label htmlFor="feedback-preview">预览</label>
        <textarea id="feedback-preview" value={draft} readOnly rows={4} />
      </fieldset>
      <p className={styles.notice}>仅复制到剪贴板，不自动发送。请勿填写密码、密钥或未公开稿件。公开发帖前请删除邮箱。关闭窗口会清空表单。</p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {copied && <p role="status">已复制，尚未发送。</p>}
      <footer className={styles.actions}>
        <button type="button" disabled={busy} onClick={close}>关闭</button>
        <button type="submit" className={styles.primary} disabled={busy}>{busy ? "正在复制…" : "复制反馈"}</button>
      </footer>
    </form>
  </AppDialog>;
}

