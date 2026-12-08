import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  PayloadTooLargeException,
} from '../common/http-error';

export type LessonAssetKind = 'slides' | 'expected-image';

export interface LessonAssetFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export const MAX_LESSON_ASSET_BYTES = 25 * 1024 * 1024;

const slideTypes: Record<
  string,
  { contentType: string; resourceType: 'PDF' | 'PPT' }
> = {
  '.pdf': { contentType: 'application/pdf', resourceType: 'PDF' },
  '.ppt': {
    contentType: 'application/vnd.ms-powerpoint',
    resourceType: 'PPT',
  },
  '.pptx': {
    contentType:
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    resourceType: 'PPT',
  },
};

const imageTypes: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export function validateLessonAsset(
  file: LessonAssetFile,
  kind: LessonAssetKind,
) {
  if (file.size < 1) {
    throw new BadRequestException('File must be between 1 byte and 25 MB');
  }
  if (file.size > MAX_LESSON_ASSET_BYTES) {
    throw new PayloadTooLargeException(
      'The file is too large. Maximum allowed size is 25 MB.',
    );
  }

  const originalName = file.originalname.split(/[\\/]/).pop() ?? '';
  const extension = originalName
    .slice(originalName.lastIndexOf('.'))
    .toLowerCase();
  const header = file.buffer;
  if (kind === 'slides') {
    const expectedType = slideTypes[extension];
    if (!expectedType || expectedType.contentType !== file.mimetype) {
      throw new BadRequestException('Slides must be a PDF, PPT, or PPTX file');
    }
    if (!hasValidSignature(extension, header)) {
      throw new BadRequestException(
        'File content does not match its file type',
      );
    }
    return {
      originalName,
      extension,
      contentType: expectedType.contentType,
      resourceType: expectedType.resourceType,
    };
  }

  const expectedContentType = imageTypes[extension];
  if (!expectedContentType || expectedContentType !== file.mimetype) {
    throw new BadRequestException(
      'Expected-result images must be JPG, PNG, or WebP files',
    );
  }
  if (!hasValidSignature(extension, header)) {
    throw new BadRequestException('File content does not match its file type');
  }
  return {
    originalName,
    extension,
    contentType: expectedContentType,
    resourceType: undefined,
  };
}

function hasValidSignature(extension: string, header: Buffer): boolean {
  if (extension === '.pdf') {
    return header.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (extension === '.ppt') {
    return header
      .subarray(0, 8)
      .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  }
  if (extension === '.pptx') {
    return header.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  }
  if (extension === '.png') {
    return header
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (extension === '.webp') {
    return (
      header.subarray(0, 4).toString('ascii') === 'RIFF' &&
      header.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (extension === '.jpg' || extension === '.jpeg') {
    return header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  }
  return false;
}

export function createLessonAssetKey(
  teacherId: string,
  lessonId: string,
  kind: LessonAssetKind,
  originalName: string,
): string {
  const safeName = originalName.replace(/[^\w.-]/g, '_').slice(-120);
  return `teachers/${teacherId}/lessons/${lessonId}/${kind}/${randomUUID()}-${safeName}`;
}
