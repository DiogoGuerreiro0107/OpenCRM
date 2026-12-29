import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateContactDto } from "./dto/create-contact.dto";
import { UpdateContactDto } from "./dto/update-contact.dto";
import { QueryContactsDto } from "./dto/query-contacts.dto";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { assertClientNotAnonymized } from "../personal-data/anonymized";

/** Chave da lista de contactos (nome, id): cursor e ordem. */
const NAME_KEY: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

@Injectable()
export class ContactsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Página da lista, por (nome, id). Os seletores pedem só a primeira, com `limit` pequeno. */
  findAll(query: QueryContactsDto) {
    const where: Prisma.ContactWhereInput = {};
    // searchText = nome, email, telefone e telemóvel sem acentos (trigger); «contém» usa o índice pg_trgm.
    const term = query.search ? foldSearch(query.search.trim()) : "";
    if (term) where.searchText = { contains: term };
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.companyId) where.companyId = query.companyId;

    return readPage(NAME_KEY, query, (after, take) =>
      this.prisma.contact.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(NAME_KEY),
        take,
        include: { company: { select: { id: true, name: true } } },
      }),
    );
  }

  async findOne(id: string) {
    const contact = await this.prisma.contact.findUnique({
      where: { id },
      include: { company: true },
    });
    if (!contact) throw new NotFoundException("Contacto não encontrado");
    return contact;
  }

  create(dto: CreateContactDto) {
    return this.prisma.contact.create({ data: dto });
  }

  async update(id: string, dto: UpdateContactDto) {
    const existing = await this.prisma.contact.findUnique({ where: { id }, select: { anonymizedAt: true } });
    if (!existing) throw new NotFoundException("Contacto não encontrado");
    assertClientNotAnonymized(existing, "contact");
    return this.prisma.contact.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    await this.ensureExists(id);
    // Encomendas (Fase 6a): o cliente não desaparece de uma encomenda.
    if ((await this.prisma.salesOrder.count({ where: { contactId: id } })) > 0) {
      throw new ConflictException("O contacto tem encomendas: não se pode eliminar");
    }
    // Propostas internas (Fase 8a): o cliente não desaparece de uma proposta.
    if ((await this.prisma.proposal.count({ where: { contactId: id } })) > 0) {
      throw new ConflictException("O contacto tem propostas: não se pode eliminar");
    }
    // Equipamentos (Fase 9a): o equipamento não fica sem dono.
    if ((await this.prisma.equipment.count({ where: { contactId: id } })) > 0) {
      throw new ConflictException("O contacto tem equipamentos: não se pode eliminar");
    }
    // Contratos (Fase 9b): o contrato não fica sem cliente.
    if ((await this.prisma.contract.count({ where: { contactId: id } })) > 0) {
      throw new ConflictException("O contacto tem contratos: não se pode eliminar");
    }
    // Os valores dos campos personalizados não têm chave estrangeira (polimórficos): apagam-se juntamente.
    await this.prisma.$transaction([
      this.prisma.customFieldValue.deleteMany({ where: { entityType: "CONTACT", entityId: id } }),
      this.prisma.contact.delete({ where: { id } }),
    ]);
  }

  private async ensureExists(id: string) {
    const exists = await this.prisma.contact.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException("Contacto não encontrado");
  }
}
