/* eslint-disable react/prop-types */
import * as SwitchPrimitive from "@radix-ui/react-switch";

export function Switch({
  checked = false,
  onCheckedChange,
  disabled = false,
  id,
  "aria-label": ariaLabel,
}) {
  return (
    <SwitchPrimitive.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      style={{
        width: "36px",
        height: "20px",
        borderRadius: "999px",
        border: "1px solid #cbd5e1",
        background: checked ? "#2563eb" : "#e2e8f0",
        padding: "2px",
        display: "inline-flex",
        alignItems: "center",
        transition: "all 150ms ease",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <SwitchPrimitive.Thumb
        style={{
          width: "16px",
          height: "16px",
          borderRadius: "999px",
          background: "#ffffff",
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
          transform: checked ? "translateX(16px)" : "translateX(0)",
          transition: "transform 150ms ease",
          display: "block",
        }}
      />
    </SwitchPrimitive.Root>
  );
}
