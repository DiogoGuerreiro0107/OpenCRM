import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma, ReadScope, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ALWAYS_SEES_ALL, DEFAULT_READ_SCOPE, isReadArea, READ_AREA_KEYS, READ_AREAS, ReadArea, teamOf, Viewer } from "./read-scopes";

const ROLE_ORDER = Object.values(Role);
const key = (area: ReadArea, role: Role) => `${area}:${role}`;

/**
 * O avaliador dos âmbitos de leitura (Fase 10b1): um só sítio decide o que cada pessoa vê. As listas juntam o filtro
 * à pergunta à base de dados (nunca filtram depois); as fichas e as ligações perguntam se o registo é visível (`404`
 * se não for, como se não existisse). A configuração fica em memória (uma só instância do backend), como as escritas.
 */
@Injectable()
export class ScopesService implements OnModuleInit {
  private overrides = new Map<string, ReadScope>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  async reload() {
    const rows = await this.prisma.readScopeSetting.findMany();
    this.overrides = new Map(rows.filter((r) => isReadArea(r.area)).map((r) => [key(r.area as ReadArea, r.role), r.scope]));
  }

  scopeFor(role: Role, area: ReadArea): ReadScope {
    if (role === ALWAYS_SEES_ALL) return "ALL";
    return this.overrides.get(key(area, role)) ?? DEFAULT_READ_SCOPE;
  }

  /** Os âmbitos do próprio, por área (a interface avisa quando não vê tudo). */
  readScopesFor(role: Role): Record<ReadArea, ReadScope> {
    return Object.fromEntries(READ_AREA_KEYS.map((area) => [area, this.scopeFor(role, area)])) as Record<ReadArea, ReadScope>;
  }

  list() {
    return READ_AREA_KEYS.map((area) => ({
      area,
      label: READ_AREAS[area].label,
      description: READ_AREAS[area].description,
      scopes: Object.fromEntries(ROLE_ORDER.map((role) => [role, this.scopeFor(role, area)])) as Record<Role, ReadScope>,
      isDefault: ROLE_ORDER.every((role) => !this.overrides.has(key(area, role))),
    }));
  }

  private assertArea(area: string): asserts area is ReadArea {
    if (!isReadArea(area)) throw new NotFoundException("Área não encontrada");
  }

  /** Define o âmbito de um papel numa área. `ALL` é a predefinição: apaga a linha. */
  async set(area: string, role: Role, scope: ReadScope) {
    this.assertArea(area);
    if (role === ALWAYS_SEES_ALL) throw new BadRequestException("O Administrador vê sempre tudo (não pode ser restringido)");
    if (scope === DEFAULT_READ_SCOPE) await this.prisma.readScopeSetting.deleteMany({ where: { area, role } });
    else await this.prisma.readScopeSetting.upsert({ where: { area_role: { area, role } }, update: { scope }, create: { area, role, scope } });
    await this.reload();
    return this.list();
  }

  /** Volta à predefinição (todos veem tudo nesta área). */
  async reset(area: string) {
    this.assertArea(area);
    await this.prisma.readScopeSetting.deleteMany({ where: { area } });
    await this.reload();
    return this.list();
  }

  /** A equipa de alguém (diretos e indiretos), lida agora: dezenas de linhas, sem cache para nunca ficar atrasada. */
  async team(userId: string): Promise<string[]> {
    return teamOf(await this.prisma.user.findMany({ select: { id: true, managerId: true } }), userId);
  }

  /** Os responsáveis cujos registos o utilizador vê nesta área; `null` = todos. */
  async visibleOwners(viewer: Viewer | undefined, area: ReadArea): Promise<string[] | null> {
    if (!viewer) return null;
    const scope = this.scopeFor(viewer.role, area);
    if (scope === "ALL") return null;
    if (scope === "OWN") return [viewer.userId];
    return [viewer.userId, ...(await this.team(viewer.userId))];
  }

  /** Filtro das leads: as dos responsáveis visíveis e as que não têm responsável (estão por atribuir). */
  async leadWhere(viewer: Viewer | undefined): Promise<Prisma.LeadWhereInput> {
    const owners = await this.visibleOwners(viewer, "leads");
    return owners ? { OR: [{ responsavelId: { in: owners } }, { responsavelId: null }] } : {};
  }

  async dealWhere(viewer: Viewer | undefined): Promise<Prisma.DealWhereInput> {
    const owners = await this.visibleOwners(viewer, "deals");
    return owners ? { ownerId: { in: owners } } : {};
  }

  /**
   * O registo é visível? Só as leads e os negócios têm âmbito (os outros tipos são sempre visíveis). Quando o âmbito é
   * `ALL` não pergunta nada à base de dados (o serviço do registo trata do que não existe).
   */
  async canSee(viewer: Viewer | undefined, entityType: string, id: string): Promise<boolean> {
    if (entityType === "LEAD") {
      const where = await this.leadWhere(viewer);
      return Object.keys(where).length === 0 || (await this.prisma.lead.count({ where: { AND: [where, { id }] } })) > 0;
    }
    if (entityType === "DEAL") {
      const where = await this.dealWhere(viewer);
      return Object.keys(where).length === 0 || (await this.prisma.deal.count({ where: { AND: [where, { id }] } })) > 0;
    }
    return true;
  }

  async assertVisible(viewer: Viewer | undefined, entityType: string, id: string, message = "Registo não encontrado") {
    if (!(await this.canSee(viewer, entityType, id))) throw new NotFoundException(message);
  }
}
