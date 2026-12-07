import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Equipment, Prisma, ServiceWarranty } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { monotonicNow } from "../common/monotonic-clock";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { equipmentCode, sameOwner, serialKeyOf, warrantyAnswer, warrantyState } from "./equipment-rules";
import { CreateEquipmentDto, QueryEquipmentDto, UpdateEquipmentDto } from "./dto/equipment.dto";

const INCLUDE = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true, companyId: true } },
  product: { select: { id: true, sku: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  _count: { select: { serviceCases: true } },
} satisfies Prisma.EquipmentInclude;

type Row = Prisma.EquipmentGetPayload<{ include: typeof INCLUDE }>;
type Tx = Prisma.TransactionClient;
type Customer = { companyId: string | null; contactId: string | null };

/** Mais recentes primeiro. */
const LIST_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);
const ptDay = (s: string) => s.split("-").reverse().join("/");
const today = () => dayIn(new Date(), DEFAULT_TIME_ZONE);
const clean = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/** O que uma assistência recebe ao ligar-se a um equipamento (Fase 9a). */
export interface ServiceCaseLink {
  equipment: Equipment;
  code: string;
  /** Cliente da assistência: o do pedido ou, sem ele, o do equipamento. */
  companyId: string | null;
  contactId: string | null;
  /** Garantia pela data de hoje; `null` se o equipamento não tiver data (a assistência fica como está). */
  underWarranty: ServiceWarranty | null;
}

/**
 * Equipamentos dos clientes (Fase 9a, docs/plano-fase-9-extras.md): ficha própria (marca, modelo, série única, compra
 * e garantia), histórico das assistências ligadas e a garantia calculada pela data. Um equipamento com assistências
 * não se apaga: retira-se (`active = false`), sai dos seletores e guarda o histórico.
 */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
  ) {}

  private view(row: Row, onDay = today()) {
    const { _count, purchaseDate, warrantyUntil, ...rest } = row;
    return {
      ...rest,
      code: equipmentCode(row.number),
      purchaseDate: day(purchaseDate),
      warrantyUntil: day(warrantyUntil),
      warranty: warrantyState(warrantyUntil, onDay),
      serviceCaseCount: _count.serviceCases,
    };
  }

  async findPage(query: QueryEquipmentDto) {
    const where: Prisma.EquipmentWhereInput = {};
    const term = query.search?.trim();
    if (term) {
      const folded = foldSearch(term);
      const number = /^(?:eq-?)?0*(\d{1,9})$/i.exec(term);
      where.OR = [
        ...(number ? [{ number: Number(number[1]) }] : []),
        { searchText: { contains: folded } },
        { company: { searchText: { contains: folded } } },
        { contact: { searchText: { contains: folded } } },
      ];
    }
    if (query.companyId) where.companyId = query.companyId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.productId) where.productId = query.productId;
    const active = query.active ?? "true";
    if (active !== "all") where.active = active === "true";
    const onDay = today();
    if (query.warranty === "none") where.warrantyUntil = null;
    if (query.warranty === "valid") where.warrantyUntil = { gte: toDay(onDay) };
    if (query.warranty === "expired") where.warrantyUntil = { lt: toDay(onDay) };
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.equipment.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: INCLUDE }),
    );
    return { ...page, items: page.items.map((row) => this.view(row, onDay)) };
  }

  async findOne(id: string) {
    const row = await this.prisma.equipment.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw new NotFoundException("Equipamento não encontrado");
    return this.view(row);
  }

  /** Nota na timeline do equipamento. */
  note(tx: Tx | PrismaService, equipmentId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType: "EQUIPMENT", entityId: equipmentId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  // ---- Validações ----

  /** Cliente válido: pelo menos um; existe; o contacto, se tiver empresa, é dessa empresa. */
  private async assertCustomer(companyId: string | null, contactId: string | null) {
    if (!companyId && !contactId) throw new BadRequestException("Indica o cliente (empresa ou contacto)");
    if (companyId && !(await this.prisma.company.count({ where: { id: companyId } }))) throw new BadRequestException("Empresa não encontrada");
    if (contactId) {
      const contact = await this.prisma.contact.findUnique({ where: { id: contactId }, select: { companyId: true } });
      if (!contact) throw new BadRequestException("Contacto não encontrado");
      if (companyId && contact.companyId && contact.companyId !== companyId) throw new BadRequestException("Esse contacto é de outra empresa");
    }
  }

  private async assertProduct(productId: string) {
    if (!this.modules.isEnabled("produtos")) throw new BadRequestException("O módulo «Produtos» está desligado");
    if (!(await this.prisma.product.count({ where: { id: productId } }))) throw new BadRequestException("Produto não encontrado");
  }

  private assertDates(purchaseDate: Date | null, warrantyUntil: Date | null) {
    if (purchaseDate && warrantyUntil && warrantyUntil < purchaseDate) throw new BadRequestException("A garantia não pode acabar antes da compra");
  }

  /** Série livre (sem contar com o próprio equipamento): a mensagem diz qual a tem. */
  private async assertSerialFree(serialNumber: string | null, exceptId: string | null) {
    const serialKey = serialKeyOf(serialNumber);
    if (!serialKey) return;
    const other = await this.prisma.equipment.findUnique({ where: { serialKey }, select: { id: true, number: true } });
    if (other && other.id !== exceptId) throw new ConflictException(`Esse n.º de série já é do equipamento ${equipmentCode(other.number)}`);
  }

  /** Gravações com a série: dois pedidos ao mesmo tempo com a mesma série dão 409, não 500. */
  private async withSerialGuard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Esse n.º de série já é de outro equipamento");
      throw err;
    }
  }

  // ---- Ficha ----

  async create(dto: CreateEquipmentDto, userId: string) {
    const companyId = dto.companyId || null;
    const contactId = dto.contactId || null;
    await this.assertCustomer(companyId, contactId);
    if (dto.productId) await this.assertProduct(dto.productId);
    const purchaseDate = dto.purchaseDate ? toDay(dto.purchaseDate) : null;
    const warrantyUntil = dto.warrantyUntil ? toDay(dto.warrantyUntil) : null;
    this.assertDates(purchaseDate, warrantyUntil);
    const serialNumber = clean(dto.serialNumber) ?? null;
    await this.assertSerialFree(serialNumber, null);
    const created = await this.withSerialGuard(() =>
      this.prisma.$transaction(async (tx) => {
        const e = await tx.equipment.create({
          data: {
            companyId,
            contactId,
            productId: dto.productId || null,
            name: clean(dto.name),
            brand: clean(dto.brand),
            model: clean(dto.model),
            serialNumber,
            location: clean(dto.location),
            purchaseDate,
            warrantyUntil,
            notes: clean(dto.notes),
            createdById: userId,
          },
        });
        await this.note(tx, e.id, `Equipamento ${equipmentCode(e.number)} criado`, userId);
        return e;
      }),
    );
    return this.findOne(created.id);
  }

  async update(id: string, dto: UpdateEquipmentDto, userId: string) {
    const existing = await this.prisma.equipment.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Equipamento não encontrado");
    const companyId = dto.companyId === undefined ? existing.companyId : dto.companyId;
    const contactId = dto.contactId === undefined ? existing.contactId : dto.contactId;
    if (dto.companyId !== undefined || dto.contactId !== undefined) await this.assertCustomer(companyId, contactId);
    if (dto.productId) await this.assertProduct(dto.productId);
    const purchaseDate = dto.purchaseDate === undefined ? existing.purchaseDate : dto.purchaseDate ? toDay(dto.purchaseDate) : null;
    const warrantyUntil = dto.warrantyUntil === undefined ? existing.warrantyUntil : dto.warrantyUntil ? toDay(dto.warrantyUntil) : null;
    this.assertDates(purchaseDate, warrantyUntil);
    const serialNumber = clean(dto.serialNumber);
    if (serialNumber !== undefined) await this.assertSerialFree(serialNumber, id);

    await this.withSerialGuard(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.equipment.update({
          where: { id },
          data: {
            companyId: dto.companyId,
            contactId: dto.contactId,
            productId: dto.productId,
            name: clean(dto.name),
            brand: clean(dto.brand),
            model: clean(dto.model),
            serialNumber,
            location: clean(dto.location),
            purchaseDate: dto.purchaseDate === undefined ? undefined : purchaseDate,
            warrantyUntil: dto.warrantyUntil === undefined ? undefined : warrantyUntil,
            notes: clean(dto.notes),
            active: dto.active,
          },
          include: { company: { select: { name: true } }, contact: { select: { name: true } } },
        });
        const notes: string[] = [];
        if (updated.companyId !== existing.companyId || updated.contactId !== existing.contactId) {
          notes.push(`Cliente alterado: ${[updated.company?.name, updated.contact?.name].filter(Boolean).join(" · ")}`);
        }
        if (updated.serialNumber !== existing.serialNumber) {
          notes.push(updated.serialNumber ? `N.º de série: ${updated.serialNumber}` : "N.º de série apagado");
        }
        if (day(updated.warrantyUntil) !== day(existing.warrantyUntil)) {
          const until = day(updated.warrantyUntil);
          notes.push(until ? `Garantia até ${ptDay(until)}` : "Data da garantia apagada");
        }
        if (updated.active !== existing.active) notes.push(updated.active ? "Equipamento reativado" : "Equipamento retirado");
        for (const description of notes) await this.note(tx, id, description, userId);
      }),
    );
    return this.findOne(id);
  }

  /**
   * Só sem assistências, leituras dos contadores nem contratos (senão, retira-se). Os valores dos campos personalizados
   * vão juntamente.
   */
  async remove(id: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const e = await tx.equipment.findUnique({ where: { id }, select: { _count: { select: { serviceCases: true, readings: true, contracts: true } } } });
        if (!e) throw new NotFoundException("Equipamento não encontrado");
        if (e._count.serviceCases > 0) throw new ConflictException("O equipamento tem assistências: retira-o em vez de o apagar");
        if (e._count.readings > 0 || e._count.contracts > 0) throw new ConflictException("O equipamento tem contratos ou leituras: retira-o em vez de o apagar");
        await tx.customFieldValue.deleteMany({ where: { entityType: "EQUIPMENT", entityId: id } });
        await tx.equipment.delete({ where: { id } });
      });
    } catch (err) {
      // Uma assistência, leitura ou contrato ligado entretanto (chaves estrangeiras RESTRICT).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
        throw new ConflictException("O equipamento tem assistências, contratos ou leituras: retira-o em vez de o apagar");
      }
      throw err;
    }
  }

  // ---- Assistências ----

  private assertModule() {
    if (!this.modules.isEnabled("equipamentos")) throw new BadRequestException("O módulo «Equipamentos» está desligado");
  }

  /** Empresa do contacto (para comparar com a do equipamento quando a assistência só tem contacto). */
  private async contactCompany(contactId: string | null) {
    if (!contactId) return null;
    return (await this.prisma.contact.findUnique({ where: { id: contactId }, select: { companyId: true } }))?.companyId ?? null;
  }

  /**
   * Ligar uma assistência a um equipamento: o equipamento existe e está ativo; sem cliente, a assistência fica com o
   * do equipamento; com cliente, o equipamento tem de ser dele. Devolve a garantia calculada pela data de hoje.
   */
  async linkForServiceCase(equipmentId: string, customer: Customer): Promise<ServiceCaseLink> {
    this.assertModule();
    const equipment = await this.prisma.equipment.findUnique({ where: { id: equipmentId } });
    if (!equipment) throw new BadRequestException("Equipamento não encontrado");
    const code = equipmentCode(equipment.number);
    if (!equipment.active) throw new BadRequestException(`O equipamento ${code} está retirado`);
    let { companyId, contactId } = customer;
    if (!companyId && !contactId) {
      companyId = equipment.companyId;
      contactId = equipment.contactId;
    } else if (!sameOwner(equipment, { companyId, contactId, contactCompanyId: await this.contactCompany(contactId) })) {
      throw new BadRequestException(`O equipamento ${code} é de outro cliente`);
    }
    const state = warrantyState(equipment.warrantyUntil, today());
    return { equipment, code, companyId, contactId, underWarranty: state === "none" ? null : warrantyAnswer(state) };
  }

  /**
   * «Criar ficha do equipamento» a partir de uma assistência: com a série de um equipamento do mesmo cliente, é esse
   * (se estiver ativo); de outro cliente, 409; sem série conhecida, cria um com a marca, o modelo, a série e o cliente.
   */
  async fromServiceCase(
    serviceCase: { code: string; brand: string | null; model: string | null; serialNumber: string | null },
    customer: Customer,
    userId: string,
  ): Promise<{ equipment: Equipment; created: boolean }> {
    if (!this.modules.isEnabled("equipamentos")) throw new NotFoundException();
    if (!customer.companyId && !customer.contactId) throw new BadRequestException("A assistência não tem cliente: indica-o antes de criar a ficha");
    if (!serviceCase.brand && !serviceCase.model && !serviceCase.serialNumber) {
      throw new BadRequestException("A assistência não tem marca, modelo nem n.º de série");
    }
    const serialKey = serialKeyOf(serviceCase.serialNumber);
    if (serialKey) {
      const existing = await this.prisma.equipment.findUnique({ where: { serialKey } });
      if (existing) {
        const code = equipmentCode(existing.number);
        if (!sameOwner(existing, { ...customer, contactCompanyId: await this.contactCompany(customer.contactId) })) {
          throw new ConflictException(`Esse n.º de série é do equipamento ${code}, de outro cliente`);
        }
        if (!existing.active) throw new ConflictException(`Esse n.º de série é do equipamento ${code}, que está retirado: reativa-o primeiro`);
        return { equipment: existing, created: false };
      }
    }
    const equipment = await this.withSerialGuard(() =>
      this.prisma.$transaction(async (tx) => {
        const e = await tx.equipment.create({
          data: {
            companyId: customer.companyId,
            contactId: customer.contactId,
            brand: serviceCase.brand,
            model: serviceCase.model,
            serialNumber: serviceCase.serialNumber,
            createdById: userId,
          },
        });
        await this.note(tx, e.id, `Equipamento ${equipmentCode(e.number)} criado a partir da assistência ${serviceCase.code}`, userId);
        return e;
      }),
    );
    return { equipment, created: true };
  }
}
