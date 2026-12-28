import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import * as bcrypt from "bcrypt";
import { PrismaService } from "../prisma/prisma.service";
import { CreateUserDto } from "./dto/create-user.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import { RealtimeService } from "../realtime/realtime.service";
import { stopRunningTimers } from "../time-entries/time-entry-rules";
import { hashToken } from "../common/secrets";
import { teamOf } from "../auth/read-scopes";

/** Campos que podem sair para a API. NUNCA passwordHash, refreshToken nem resetTokenHash. */
const MANAGED_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  active: true,
  createdAt: true,
  managerId: true,
  manager: { select: { id: true, name: true } },
} as const;

const normalizeEmail = (email: string) => email.trim().toLowerCase();

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email: normalizeEmail(email) } });
  }

  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  /** Estado atual do utilizador, lido em cada pedido autenticado (papel e estado nunca vêm só do token). */
  findAuthContext(id: string) {
    return this.prisma.user.findUnique({ where: { id }, select: { id: true, email: true, role: true, active: true } });
  }

  /** Para dropdowns (responsável, atribuído a…): só utilizadores ativos. */
  findAllSummary() {
    return this.prisma.user.findMany({
      where: { active: true },
      select: { id: true, name: true, email: true, role: true },
      orderBy: { name: "asc" },
    });
  }

  findAllManaged() {
    return this.prisma.user.findMany({ select: MANAGED_USER_SELECT, orderBy: { name: "asc" } });
  }

  /**
   * O responsável direto (Fase 10b1): existe, está ativo, não é o próprio e não está abaixo dele (seria um ciclo: a
   * equipa de cada um deixava de ter fim).
   */
  private async assertManager(userId: string | null, managerId: string) {
    if (managerId === userId) throw new BadRequestException("Um utilizador não pode ser o seu próprio responsável");
    const manager = await this.prisma.user.findUnique({ where: { id: managerId }, select: { active: true } });
    if (!manager) throw new BadRequestException("Responsável não encontrado");
    if (!manager.active) throw new BadRequestException("Esse utilizador está desativado");
    if (userId && teamOf(await this.prisma.user.findMany({ select: { id: true, managerId: true } }), userId).includes(managerId)) {
      throw new BadRequestException("Esse utilizador está abaixo deste na hierarquia (seria um ciclo)");
    }
  }

  async createUser(dto: CreateUserDto) {
    if (dto.managerId) await this.assertManager(null, dto.managerId);
    try {
      return await this.prisma.user.create({
        data: {
          name: dto.name.trim(),
          email: normalizeEmail(dto.email),
          role: dto.role,
          managerId: dto.managerId,
          passwordHash: await bcrypt.hash(dto.password, 10),
        },
        select: MANAGED_USER_SELECT,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictException("Já existe um utilizador com este email");
      }
      throw err;
    }
  }

  async updateUser(actingUserId: string, id: string, dto: UpdateUserDto) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("Utilizador não encontrado");

    if (dto.managerId) await this.assertManager(id, dto.managerId);
    const deactivating = dto.active === false && target.active;
    const changingRole = dto.role !== undefined && dto.role !== target.role;

    if (id === actingUserId && (deactivating || changingRole)) {
      throw new BadRequestException("Não podes desativar a tua própria conta nem alterar o teu próprio papel");
    }

    const losesAdminRights = target.role === "ADMINISTRADOR" && target.active && (deactivating || changingRole);
    if (losesAdminRights) {
      const otherActiveAdmins = await this.prisma.user.count({
        where: { role: "ADMINISTRADOR", active: true, id: { not: id } },
      });
      if (otherActiveAdmins === 0) {
        throw new BadRequestException("Tem de existir pelo menos um Administrador ativo");
      }
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        role: dto.role,
        active: dto.active,
        managerId: dto.managerId,
        // Desativar termina a sessão: o refresh token deixa de servir (o de acesso é recusado em cada pedido).
        ...(deactivating ? { refreshToken: null } : {}),
      },
      select: MANAGED_USER_SELECT,
    });

    // Um utilizador desativado deixa de receber eventos em tempo real: fecha-lhe as ligações abertas.
    if (deactivating) this.realtime.disconnectUser(id);
    // E o cronómetro dele para (Fase 4b): ninguém mais o pararia. Sem automações (não foi trabalho que acabou).
    if (deactivating) await stopRunningTimers(this.prisma, { userId: id });
    return updated;
  }

  /** O Administrador define uma password nova a outro utilizador; as sessões desse utilizador terminam. */
  async setPasswordByAdmin(id: string, newPassword: string) {
    const exists = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException("Utilizador não encontrado");
    await this.updatePassword(id, await bcrypt.hash(newPassword, 10));
  }

  create(data: { email: string; name: string; passwordHash: string; role?: Role }) {
    return this.prisma.user.create({ data });
  }

  setRefreshToken(id: string, refreshToken: string | null) {
    return this.prisma.user.update({ where: { id }, data: { refreshToken } });
  }

  /** Procura pelo token em claro que veio no email: na base de dados só existe o SHA-256 (ver common/secrets.ts). */
  findByResetToken(token: string) {
    return this.prisma.user.findUnique({ where: { resetTokenHash: hashToken(token) } });
  }

  /** Recebe o token em claro e guarda só o hash. `null` limpa o pedido. */
  setResetToken(id: string, resetToken: string | null, resetTokenExpiresAt: Date | null) {
    return this.prisma.user.update({
      where: { id },
      data: { resetTokenHash: resetToken === null ? null : hashToken(resetToken), resetTokenExpiresAt },
    });
  }

  updatePassword(id: string, passwordHash: string) {
    return this.prisma.user.update({
      where: { id },
      data: { passwordHash, resetTokenHash: null, resetTokenExpiresAt: null, refreshToken: null },
    });
  }
}
