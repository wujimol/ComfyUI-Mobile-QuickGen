import { app } from "../../scripts/app.js";

app.registerExtension({
    name: "ComfyUI.MobileQuickGen.Launcher",
    setup() {
        if (document.getElementById("mqg-desktop-launcher")) return;
        const btn = document.createElement("a");
        btn.id = "mqg-desktop-launcher";
        btn.href = "/mobile";
        btn.textContent = "📱 手机端";
        btn.title = "打开 Mobile QuickGen 手机快速生图界面";
        Object.assign(btn.style, {
            position: "fixed",
            right: "14px",
            bottom: "14px",
            zIndex: "9999",
            padding: "7px 12px",
            borderRadius: "999px",
            background: "rgba(24, 24, 32, 0.86)",
            color: "#f5f5fa",
            border: "1px solid rgba(255,255,255,0.16)",
            fontSize: "12px",
            fontWeight: "600",
            textDecoration: "none",
            backdropFilter: "blur(8px)",
            boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
            transition: "transform 0.15s ease, background 0.15s ease",
        });
        btn.addEventListener("mouseenter", () => {
            btn.style.background = "rgba(99, 102, 241, 0.92)";
            btn.style.transform = "translateY(-1px)";
        });
        btn.addEventListener("mouseleave", () => {
            btn.style.background = "rgba(24, 24, 32, 0.86)";
            btn.style.transform = "translateY(0)";
        });
        document.body.appendChild(btn);
    },
});
