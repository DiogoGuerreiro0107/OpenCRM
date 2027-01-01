import { NavLink } from "react-router-dom";

/** Os separadores da página do mapa (Fase 10g2): o mapa das empresas e a rota do dia. */
export function MapTabs() {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`;
  return (
    <nav aria-label="Mapa" className="mr-2 flex items-center gap-1">
      <NavLink to="/mapa" end className={tab}>
        Mapa
      </NavLink>
      <NavLink to="/mapa/rota" className={tab}>
        Rota do dia
      </NavLink>
    </nav>
  );
}
