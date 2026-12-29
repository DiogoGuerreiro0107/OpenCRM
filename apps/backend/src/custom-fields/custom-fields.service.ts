import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { CustomFieldType, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { PermissionsService } from "../auth/permissions.service";
import { CreateCustomFieldDto } from "./dto/create-custom-field.dto";
import { UpdateCustomFieldDto } from "./dto/update-custom-field.dto";
import { QueryCustomFieldsDto } from "./dto/query-custom-fields.dto";
import { UpsertCustomFieldValuesDto } from "./dto/upsert-custom-field-values.dto";
import { CUSTOM_FIELD_ENTITIES, CustomFieldEntity, CustomFieldEntityType } from "./entity-registry";
import { customFieldRules, customFieldShape, fromValueColumns, toValueColumns } from "./custom-field-values";
import { FieldRules, RulesError, RulesFormulaContext, defaultWithRules, formulaFields, parseRules, sameValue } from "../field-rules/field-rules";
import { FieldRulesService } from "../field-rules/field-rules.service";
import { ComputedFieldsService, execOf } from "../field-rules/computed-fields.service";
import { baseRefs } from "../field-rules/field-dictionary";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { assertClientNotAnonymized } from "../personal-data/anonymized";

/**
 * Valida as regras de um campo personalizado (Fase F1) para o tipo e as opções que o campo vai ter. «Obrigatório» é o
 * do próprio campo, não uma regra. As fórmulas (Fase F2a) validam-se com os campos que podem ler.
 */
function customRules(field: { fieldLabel: string; fieldType: CustomFieldType; options?: unknown }, rules: unknown, context?: RulesFormulaContext): FieldRules {
  if (rules && typeof rules === "object" && "required" in rules) throw new BadRequestException("«Obrigatório» é uma propriedade do campo, não uma regra");
  try {
    return parseRules(customFieldShape({ ...field, options: (field.options ?? null) as Prisma.JsonValue }), rules, context);
  } catch (err) {
    if (err instanceof RulesError) throw new BadRequestException(`Regras do campo: ${err.message}`);
    throw err;
  }
}

function slugify(label: string) {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

@Injectable()
export class CustomFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly permissions: PermissionsService,
    private readonly fieldRules: FieldRulesService,
    private readonly computed: ComputedFieldsService,
    private readonly readScopes: ScopesService,
  ) {}

  /** Os personalizados (de outros campos) cujas fórmulas leem `{fieldName}` (Fase F2a). */
  private async formulasUsing(entityType: CustomFieldEntityType, fieldName: string, exceptId: string): Promise<string[]> {
    const others = await this.prisma.customField.findMany({ where: { entityType, id: { not: exceptId } } });
    return others
      .filter((f) => {
        const rules = customFieldRules(f);
        return (["transform", "default", "validate", "compute"] as const).some((use) => formulaFields(rules, use).has(fieldName));
      })
      .map((f) => `«${f.fieldLabel}»`);
  }

  private async assertUnused(entityType: CustomFieldEntityType, field: { id: string; fieldName: string; fieldLabel: string }, action: string) {
    const users = await this.formulasUsing(entityType, field.fieldName, field.id);
    if (users.length > 0) throw new BadRequestException(`Não é possível ${action} «${field.fieldLabel}»: é lido pelas fórmulas de ${users.join(", ")}`);
  }

  /** Tipo de registo de um módulo desligado = como se não existisse (404), tal como as rotas do módulo. */
  private entity(entityType: CustomFieldEntityType): CustomFieldEntity {
    const entity = CUSTOM_FIELD_ENTITIES[entityType];
    if (entity.module && !this.modules.isEnabled(entity.module)) throw new NotFoundException();
    return entity;
  }

  findAll(query: QueryCustomFieldsDto) {
    this.entity(query.entityType);
    return this.prisma.customField.findMany({
      where: { entityType: query.entityType },
      orderBy: { sortOrder: "asc" },
    });
  }

  async create(dto: CreateCustomFieldDto, userId: string) {
    const entity = this.entity(dto.entityType);
    let fieldName = dto.fieldName ? slugify(dto.fieldName) : slugify(dto.fieldLabel);
    if (!fieldName) throw new BadRequestException("Nome do campo inválido");
    // O nome é a referência nas fórmulas (Fase F2a): não pode ser o de um campo de base. Se vier do rótulo, leva um
    // sufixo (email → email_2); escrito à mão, recusa-se.
    const reserved = baseRefs(dto.entityType);
    if (reserved.has(fieldName)) {
      if (dto.fieldName) throw new BadRequestException(`«${fieldName}» é o nome de um campo de base: escolhe outro`);
      let n = 2;
      while (reserved.has(`${fieldName}_${n}`) || (await this.prisma.customField.count({ where: { entityType: dto.entityType, fieldName: `${fieldName}_${n}` } })) > 0) n++;
      fieldName = `${fieldName}_${n}`;
    }

    const scopeId = dto.scopeId?.trim() ?? "";
    if (scopeId) {
      if (!entity.scopes) throw new BadRequestException(`Os campos de ${entity.label.toLowerCase()} não têm âmbito`);
      if (!(await entity.scopes.isValid(this.prisma, scopeId))) throw new BadRequestException(`O ${entity.scopes.label} indicado não existe`);
    }

    // Um nome não se repete entre campos que se aplicam aos mesmos registos: um campo de todos ("") colide com os de
    // qualquer âmbito, e um de um âmbito com os de todos e os desse âmbito.
    const existing = await this.prisma.customField.findFirst({
      where: { entityType: dto.entityType, fieldName, ...(scopeId ? { scopeId: { in: ["", scopeId] } } : {}) },
    });
    if (existing) throw new BadRequestException("Já existe um campo com este nome para esta entidade");

    const rules = customRules(dto, dto.rules, await this.fieldRules.customContext(dto.entityType, { scopeId }));
    if (rules.computeFormula && dto.isRequired) throw new BadRequestException("Um campo calculado não é obrigatório (não se escreve)");
    const created = await this.prisma.customField.create({
      data: { ...dto, scopeId, fieldName, options: dto.options as Prisma.InputJsonValue, rules: rules as Prisma.InputJsonValue },
    });
    await this.fieldRules.customFieldsChanged();
    // Um calculado novo calcula-se logo em todos os registos (Fase F2b).
    if (rules.computeFormula) await this.fieldRules.startRecompute(created, userId, true);
    return created;
  }

  /** Âmbitos cujos campos se aplicam a um registo: todos ("") e, nos tipos com âmbitos, o do registo. */
  private async scopesOf(entityType: CustomFieldEntityType, entityId: string) {
    const scopes = (CUSTOM_FIELD_ENTITIES[entityType] as CustomFieldEntity).scopes;
    if (!scopes) return [""];
    const scope = await scopes.of(this.prisma, entityId);
    return scope ? ["", scope] : [""];
  }

  async update(id: string, dto: UpdateCustomFieldDto, userId: string) {
    const field = await this.prisma.customField.findUnique({ where: { id } });
    if (!field) throw new NotFoundException("Campo personalizado não encontrado");

    // Mudar o tipo com valores guardados deixá-los-ia na coluna errada (ilegíveis).
    if (dto.fieldType && dto.fieldType !== field.fieldType) {
      const count = await this.prisma.customFieldValue.count({ where: { customFieldId: id } });
      if (count > 0) {
        throw new BadRequestException(
          `Não é possível mudar o tipo de um campo que já tem ${count} valor(es) preenchido(s). Cria um campo novo, ou apaga os valores primeiro.`,
        );
      }
    }

    // Um campo que fórmulas leem não muda de tipo nem de nome (Fase F2a).
    const entityType = field.entityType as CustomFieldEntityType;
    if (dto.fieldType && dto.fieldType !== field.fieldType) await this.assertUnused(entityType, field, "mudar o tipo de");
    if (dto.fieldName !== undefined) {
      const fieldName = slugify(dto.fieldName);
      if (!fieldName) throw new BadRequestException("Nome do campo inválido");
      if (fieldName !== field.fieldName) {
        if (baseRefs(entityType).has(fieldName)) throw new BadRequestException(`«${fieldName}» é o nome de um campo de base: escolhe outro`);
        await this.assertUnused(entityType, field, "mudar o nome de");
      }
      dto.fieldName = fieldName;
    }

    // As regras têm de servir para o tipo e as opções com que o campo fica (as que já tinha, se não vierem novas).
    const rules = customRules(
      { fieldLabel: dto.fieldLabel ?? field.fieldLabel, fieldType: dto.fieldType ?? field.fieldType, options: dto.options ?? field.options },
      dto.rules ?? field.rules,
      await this.fieldRules.customContext(entityType, { id: field.id, scopeId: field.scopeId }),
    );
    if (rules.computeFormula && (dto.isRequired ?? field.isRequired)) throw new BadRequestException("Um campo calculado não é obrigatório (não se escreve)");
    const wasComputed = Boolean(customFieldRules(field).computeFormula);
    const updated = await this.prisma.customField.update({
      where: { id },
      data: { ...dto, options: dto.options as Prisma.InputJsonValue | undefined, rules: rules as Prisma.InputJsonValue },
    });
    await this.fieldRules.customFieldsChanged();
    // Campo calculado (Fase F2b): mudar a fórmula, as transformações ou as opções recalcula todos os registos; deixar
    // de ser calculado deixa os valores como estão (passam a escrever-se), sem os erros.
    const changed = dto.rules !== undefined || dto.options !== undefined || dto.fieldType !== undefined;
    if (rules.computeFormula && (changed || !wasComputed)) await this.fieldRules.startRecompute(updated, userId, true);
    else if (wasComputed && !rules.computeFormula) await this.prisma.customFieldValue.updateMany({ where: { customFieldId: id, NOT: { computeError: null } }, data: { computeError: null } });
    return updated;
  }

  async remove(id: string) {
    const field = await this.prisma.customField.findUnique({ where: { id } });
    if (!field) throw new NotFoundException("Campo personalizado não encontrado");
    await this.assertUnused(field.entityType as CustomFieldEntityType, field, "apagar");
    await this.prisma.customField.delete({ where: { id } });
    await this.fieldRules.customFieldsChanged();
  }

  /**
   * Os valores por omissão (fixos ou por fórmula) dos campos sem valor guardado, para a ficha os pré-preencher (Fase
   * F2a). Só ficam gravados quando se guarda a ficha. Uma fórmula que dá erro não pré-preenche (fica no registo).
   */
  async getDefaults(entityType: CustomFieldEntityType, entityId: string, viewer?: Viewer) {
    const entity = this.entity(entityType);
    await this.readScopes.assertVisible(viewer, entityType, entityId);
    if (!(await entity.exists(this.prisma, entityId))) throw new NotFoundException("Registo não encontrado");
    const scopeIds = await this.scopesOf(entityType, entityId);
    const fields = await this.prisma.customField.findMany({ where: { entityType, scopeId: { in: scopeIds } } });
    const stored = new Set((await this.prisma.customFieldValue.findMany({ where: { entityId, customFieldId: { in: fields.map((f) => f.id) } }, select: { customFieldId: true } })).map((v) => v.customFieldId));
    const pending = fields.map((f) => ({ f, rules: customFieldRules(f) })).filter(({ f, rules }) => !stored.has(f.id) && (rules.default !== undefined || rules.defaultFormula));
    if (pending.length === 0) return [];
    const record = pending.some(({ rules }) => rules.defaultFormula) ? await this.fieldRules.recordFor(entityType, entityId) : new Map();
    const out: { customFieldId: string; value: unknown }[] = [];
    const now = new Date();
    for (const { f, rules } of pending) {
      try {
        const value = defaultWithRules(customFieldShape(f), rules, record, now);
        if (value !== undefined && value !== null) out.push({ customFieldId: f.id, value: value instanceof Date ? value.toISOString().slice(0, 10) : value });
      } catch {
        // A fórmula deu erro (ex.: lê um campo vazio): a ficha fica sem pré-preenchimento neste campo.
      }
    }
    return out;
  }

  /** Fora do âmbito de quem lê (Fase 10b1: leads e negócios), o registo não existe: `404`. */
  async getValues(entityType: CustomFieldEntityType, entityId: string, viewer?: Viewer) {
    this.entity(entityType);
    await this.readScopes.assertVisible(viewer, entityType, entityId);
    const scopeIds = await this.scopesOf(entityType, entityId);
    const values = await this.prisma.customFieldValue.findMany({
      // Só os campos deste tipo de registo (um valor gravado por engano noutro tipo, antes da 0b, não aparece) e que
      // se aplicam a ele (numa tarefa que mudou de tipo, os valores dos campos do tipo antigo ficam guardados, ocultos).
      where: { entityType, entityId, customField: { entityType, scopeId: { in: scopeIds } } },
      include: { customField: true },
    });
    // Um calculado com erro (Fase F2b) vem vazio, com o erro.
    return values.map((v) => ({ customFieldId: v.customFieldId, value: fromValueColumns(v.customField.fieldType, v), ...(v.computeError ? { computeError: v.computeError } : {}) }));
  }

  /**
   * Grava valores. Exige: poder editar ESTE tipo de registo (a mesma regra que a edição do próprio registo), que o
   * registo exista, que cada campo pertença a este tipo de registo e que cada valor sirva para o tipo do campo.
   * Tudo ou nada: um valor inválido não grava nenhum.
   */
  async upsertValues(dto: UpsertCustomFieldValuesDto, user: Viewer) {
    const entity = this.entity(dto.entityType);
    await this.readScopes.assertVisible(user, dto.entityType, dto.entityId);
    const allowed = entity.canWrite
      ? await entity.canWrite(this.prisma, user, dto.entityId, (area) => this.permissions.canWrite(user.role, area))
      : this.permissions.canWrite(user.role, entity.writeArea);
    if (!allowed) {
      throw new ForbiddenException(`Sem permissão para alterar campos personalizados de ${entity.label.toLowerCase()}`);
    }
    if (!(await entity.exists(this.prisma, dto.entityId))) throw new NotFoundException("Registo não encontrado");
    // Fase 10c2: um contacto ou uma lead anonimizada fica só de leitura.
    if (dto.entityType === "CONTACT") assertClientNotAnonymized(await this.prisma.contact.findUnique({ where: { id: dto.entityId }, select: { anonymizedAt: true } }), "contact");
    if (dto.entityType === "LEAD") assertClientNotAnonymized(await this.prisma.lead.findUnique({ where: { id: dto.entityId }, select: { anonymizedAt: true } }), "lead");

    const fieldIds = dto.values.map((v) => v.customFieldId);
    if (new Set(fieldIds).size !== fieldIds.length) throw new BadRequestException("O mesmo campo aparece mais de uma vez");
    const fields = await this.prisma.customField.findMany({ where: { id: { in: fieldIds } } });
    const fieldById = new Map(fields.map((f) => [f.id, f]));
    const scopeIds = await this.scopesOf(dto.entityType, dto.entityId);
    // Os valores guardados: as regras só validam o que muda (Fase F1).
    const stored = await this.prisma.customFieldValue.findMany({ where: { entityId: dto.entityId, customFieldId: { in: fieldIds } } });
    const storedById = new Map(stored.map((v) => [v.customFieldId, v]));

    // Fórmulas (Fase F2a): leem o registo (campos de base e personalizados), com os valores que vêm por cima.
    const hasFormulas = fields.some((f) => {
      const rules = customFieldRules(f);
      return Boolean(rules.transformFormula || rules.validateFormula);
    });
    const incoming = new Map(dto.values.map((v) => [v.customFieldId, v.value]));
    const record = hasFormulas ? await this.fieldRules.recordFor(dto.entityType, dto.entityId, incoming) : new Map();
    const changedRefs = new Set(
      fields
        .filter((f) => {
          const before = storedById.get(f.id);
          return !sameValue(before ? fromValueColumns(f.fieldType, before) : null, incoming.get(f.id));
        })
        .map((f) => f.fieldName),
    );
    const formula = { record, changed: (ref: string) => changedRefs.has(ref) };

    // Valida TUDO antes de gravar o que quer que seja.
    const writes = dto.values.flatMap(({ customFieldId, value }) => {
      const field = fieldById.get(customFieldId);
      if (!field) throw new NotFoundException(`Campo personalizado ${customFieldId} não encontrado`);
      if (field.entityType !== dto.entityType) {
        throw new BadRequestException(`O campo «${field.fieldLabel}» não pertence a ${entity.label.toLowerCase()}`);
      }
      if (!scopeIds.includes(field.scopeId)) {
        throw new BadRequestException(`O campo «${field.fieldLabel}» não se aplica a este ${entity.scopes?.label ?? "registo"}`);
      }
      const before = storedById.get(customFieldId);
      // Um calculado (Fase F2b) não se escreve: o valor que já tem passa (uma ficha antiga manda todos) e ignora-se.
      if (customFieldRules(field).computeFormula) {
        if (sameValue(before ? fromValueColumns(field.fieldType, before) : null, value)) return [];
        throw new BadRequestException(`«${field.fieldLabel}» é um campo calculado: não se escreve`);
      }
      return [{ customFieldId, fieldName: field.fieldName, data: toValueColumns(field, value, before ? fromValueColumns(field.fieldType, before) : null, formula) }];
    });

    // Os calculados que leem um campo que mudou recalculam-se na mesma transação.
    const changedNames = new Set(writes.filter((w) => changedRefs.has(w.fieldName)).map((w) => w.fieldName));
    await this.prisma.$transaction(async (tx) => {
      for (const { customFieldId, data } of writes) {
        await tx.customFieldValue.upsert({
          where: { customFieldId_entityId: { customFieldId, entityId: dto.entityId } },
          update: data,
          create: { customFieldId, entityType: dto.entityType, entityId: dto.entityId, ...data },
        });
      }
      if (changedNames.size > 0) await this.computed.recompute(dto.entityType, [dto.entityId], changedNames, execOf(tx));
    });

    return this.getValues(dto.entityType, dto.entityId);
  }
}
