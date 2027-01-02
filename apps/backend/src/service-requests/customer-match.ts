import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { MIN_PHONE_DIGITS, normalizePhone, PHONE_SQL } from "../leads/lead-conversion";

/**
 * O contacto e a empresa de um cliente que chega por outro canal (Fase 10h2): pelo email (o contacto), senão pelo
 * telefone (o contacto pelo telefone ou pelo telemóvel; senão a empresa pelo telefone). Os telefones comparam-se como
 * na conversão das leads: só os dígitos, sem o indicativo 351. O mais antigo ganha, se houver vários.
 */
export async function matchCustomer(
  prisma: PrismaService,
  { email, phone }: { email?: string | null; phone?: string | null },
): Promise<{ contactId: string | null; companyId: string | null }> {
  const address = email?.trim();
  if (address) {
    const contact = await prisma.contact.findFirst({
      where: { email: { equals: address, mode: "insensitive" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, companyId: true },
    });
    if (contact) return { contactId: contact.id, companyId: contact.companyId };
  }
  const digits = normalizePhone(phone);
  if (digits.length < MIN_PHONE_DIGITS) return { contactId: null, companyId: null };
  const [contact] = await prisma.$queryRaw<Array<{ id: string; companyId: string | null }>>`
    SELECT "id", "companyId" FROM "Contact"
    WHERE ${Prisma.raw(PHONE_SQL('"phone"'))} = ${digits} OR ${Prisma.raw(PHONE_SQL('"mobilePhone"'))} = ${digits}
    ORDER BY "createdAt" ASC, "id" ASC LIMIT 1`;
  if (contact) return { contactId: contact.id, companyId: contact.companyId };
  const [company] = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Company" WHERE ${Prisma.raw(PHONE_SQL('"phone"'))} = ${digits}
    ORDER BY "createdAt" ASC, "id" ASC LIMIT 1`;
  return { contactId: null, companyId: company?.id ?? null };
}
