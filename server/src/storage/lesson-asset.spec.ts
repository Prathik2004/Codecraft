import {
  BadRequestException,
  PayloadTooLargeException,
} from '../common/http-error';
import { MAX_LESSON_ASSET_BYTES, validateLessonAsset } from './lesson-asset';

describe('validateLessonAsset', () => {
  it('accepts a PDF slide whose signature and MIME type match', () => {
    const file = {
      buffer: Buffer.from('%PDF-1.7'),
      originalname: 'lesson.pdf',
      mimetype: 'application/pdf',
      size: 8,
    };

    expect(validateLessonAsset(file, 'slides')).toEqual({
      originalName: 'lesson.pdf',
      extension: '.pdf',
      contentType: 'application/pdf',
      resourceType: 'PDF',
    });
  });

  it('rejects spoofed MIME types and file signatures', () => {
    expect(() =>
      validateLessonAsset(
        {
          buffer: Buffer.from('not a PDF'),
          originalname: 'lesson.pdf',
          mimetype: 'application/pdf',
          size: 9,
        },
        'slides',
      ),
    ).toThrow(BadRequestException);
  });

  it('rejects files that exceed the upload limit', () => {
    expect(() =>
      validateLessonAsset(
        {
          buffer: Buffer.from('%PDF-1.7'),
          originalname: 'lesson.pdf',
          mimetype: 'application/pdf',
          size: MAX_LESSON_ASSET_BYTES + 1,
        },
        'slides',
      ),
    ).toThrow(PayloadTooLargeException);
  });

  it('rejects slide formats in the expected-image field', () => {
    expect(() =>
      validateLessonAsset(
        {
          buffer: Buffer.from('%PDF-1.7'),
          originalname: 'lesson.pdf',
          mimetype: 'application/pdf',
          size: 8,
        },
        'expected-image',
      ),
    ).toThrow('Expected-result images must be JPG, PNG, or WebP files');
  });

  it('accepts a PNG expected-result image with a matching signature', () => {
    const file = {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      originalname: 'expected.png',
      mimetype: 'image/png',
      size: 8,
    };

    expect(validateLessonAsset(file, 'expected-image')).toEqual({
      originalName: 'expected.png',
      extension: '.png',
      contentType: 'image/png',
      resourceType: undefined,
    });
  });
});
