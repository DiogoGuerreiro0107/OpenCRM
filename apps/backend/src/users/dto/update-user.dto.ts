import { Role } from "@prisma/client";
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from "class-validator";

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /** Responsável direto (Fase 10b1); `null` tira-o. */
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsUUID()
  managerId?: string | null;
}
