import { IsString, Matches, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ResetPasswordConfirmDto {
  @ApiProperty({ example: 'rst_a1b2c3d4e5f6g7h8i9j0' })
  @IsString()
  token!: string;

  @ApiProperty({ example: 'N3wS3cur3P@ss!' })
  @IsString()
  @MinLength(12, { message: 'Mínimo 12 caracteres' })
  @Matches(/[A-Z]/, { message: 'Debe contener al menos una mayúscula' })
  @Matches(/\d/, { message: 'Debe contener al menos un dígito' })
  @Matches(/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/, {
    message: 'Debe contener al menos un carácter especial',
  })
  newPassword!: string;
}
