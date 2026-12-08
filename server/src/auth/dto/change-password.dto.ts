import { IsString, MaxLength, MinLength } from 'class-validator';
import { MaxBcryptPasswordBytes } from './password-bytes.validator';

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  currentPassword!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @MaxBcryptPasswordBytes()
  newPassword!: string;
}
