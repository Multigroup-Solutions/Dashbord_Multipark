/**
 * Central Vodafone (Integrações, só super admin): os avisos das chamadas que o
 * portal One Net manda, a lista de números (linhas, fase 3A) e quem atende cada número. A ligação antiga da consola ("Sugar CRM", acessos por
 * pessoa, toque e Xsi) saiu em dezembro de 2026; as chamadas que ela registou
 * continuam na página Central.
 */
import { Link } from "wouter";
import { PhoneCall } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CENTRAL_CALLS_UNTIL_LABEL } from "@shared/centralCalls";
import { CentralOneNetSection } from "./CentralOneNetSection";
import { CentralNumbersSection } from "./CentralNumbersSection";
import { CentralLinesSection } from "./CentralLinesSection";

export function CentralVodafoneCard() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><PhoneCall className="h-4 w-4" /> Central Vodafone</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          A ligação antiga da consola (como "Sugar CRM") foi retirada: sobrecarregava a base de dados. Se uma consola ainda tiver o CRM ligado,
          desliga-o lá. As chamadas registadas até {CENTRAL_CALLS_UNTIL_LABEL} continuam em <Link href="/central" className="underline">Comunicação → Central</Link>.
        </p>
        <CentralOneNetSection />
        <CentralLinesSection />
        <CentralNumbersSection />
      </CardContent>
    </Card>
  );
}
