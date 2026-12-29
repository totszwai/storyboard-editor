import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

interface NoteReplyInputProps {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  submitOnEnter?: boolean;
}

export function NoteReplyInput({ value, placeholder, onChange, onSubmit, submitOnEnter = true }: NoteReplyInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const style = getComputedStyle(textarea);
    const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight + borders}px`;
  }, [value]);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter") return;
    const modified = e.ctrlKey || e.metaKey;
    if (!modified && !(submitOnEnter && !e.shiftKey)) return;
    e.preventDefault();
    onSubmit();
  }

  return (
    <textarea
      ref={textareaRef}
      rows={3}
      className="field-input field-input-xs note-reply-input"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
    />
  );
}
