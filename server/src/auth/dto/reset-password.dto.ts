import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { MaxBcryptPasswordBytes } from './password-bytes.validator';

export class ValidateResetTokenDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{20,100}$/, { message: 'Reset link is invalid' })
  token!: string;
}

export class ResetPasswordDto extends ValidateResetTokenDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @MaxBcryptPasswordBytes()
  newPassword!: string;
}
