/* eslint-disable react/prop-types */
import * as AvatarPrimitive from "@radix-ui/react-avatar";

export function Avatar({ children, size = 34 }) {
  return (
    <AvatarPrimitive.Root
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: "999px",
        overflow: "hidden",
        background: "#eef2ff",
        border: "2px solid #ffffff",
        flexShrink: 0,
      }}
    >
      {children}
    </AvatarPrimitive.Root>
  );
}

export function AvatarImage(props) {
  return (
    <AvatarPrimitive.Image
      {...props}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        maxWidth: "100%",
        maxHeight: "100%",
        objectFit: "cover",
      }}
    />
  );
}

export function AvatarFallback({ children }) {
  return (
    <AvatarPrimitive.Fallback
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#4b5563",
        fontSize: "12px",
        fontWeight: 700,
      }}
    >
      {children}
    </AvatarPrimitive.Fallback>
  );
}

export function AvatarGroup({ children }) {
  return (
    <div style={{ display: "flex", alignItems: "center" }}>
      {children}
    </div>
  );
}
