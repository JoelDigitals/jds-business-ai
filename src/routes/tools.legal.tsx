import { createFileRoute } from "@tanstack/react-router";
import { ToolLayout } from "@/components/tools/ToolLayout";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/tools/legal")({
  head: () => ({ meta: [
      {"name": "description", "content": "Erhalten Sie allgemeine rechtliche Orientierung mit JDS Business AI – keine Rechtsberatung."},
      {"property": "og:title", "content": "Rechtsassistent – JDS Business AI"},
      {"property": "og:description", "content": "Erhalten Sie allgemeine rechtliche Orientierung mit JDS Business AI – keine Rechtsberatung."},
      {"property": "og:type", "content": "website"},
      {"name": "twitter:card", "content": "summary"},
{ title: "Rechtsassistent – JDS Business AI" }] }),
  component: LegalTool,
});

function LegalTool() {
  const { t } = useI18n();
  return (
    <ToolLayout
      toolKey="legal"
      title={t("tool.legal.title")}
      initial={{ question: "" }}
      buildTitle={(i) => `Rechtsfrage: ${(i.question || "Frage").slice(0, 60)}`}
    >
      {(input, set) => (
        <>
          <div>
            <Label>{t("tool.legal.question")}</Label>
            <Textarea rows={6} value={input.question} onChange={(e) => set("question", e.target.value)} className="mt-1" />
          </div>
          <p className="text-xs text-muted-foreground">{t("tool.legal.disclaimer")}</p>
        </>
      )}
    </ToolLayout>
  );
}
