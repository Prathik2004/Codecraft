import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ServiceUnavailableException } from '../common/http-error';
import type { LessonAssetFile } from './lesson-asset';

interface S3Configuration {
  bucket: string;
  client: S3Client;
  region: string;
  endpoint?: string;
  forcePathStyle: boolean;
  signedUrlTtlSeconds: number;
}

export class S3Storage {
  private configuration?: S3Configuration;

  private getConfiguration(): S3Configuration {
    if (this.configuration) return this.configuration;

    const bucket = process.env.S3_BUCKET;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    const region = process.env.S3_REGION || 'us-east-1';
    const endpoint = process.env.S3_ENDPOINT;
    if (!bucket || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException(
        'S3-compatible storage is not configured',
      );
    }

    if (endpoint) {
      let parsedEndpoint: URL;
      try {
        parsedEndpoint = new URL(endpoint);
      } catch {
        throw new ServiceUnavailableException(
          'S3_ENDPOINT must be an absolute HTTP or HTTPS URL',
        );
      }
      if (!['http:', 'https:'].includes(parsedEndpoint.protocol)) {
        throw new ServiceUnavailableException(
          'S3_ENDPOINT must be an absolute HTTP or HTTPS URL',
        );
      }
    }

    const ttl = Number(process.env.S3_SIGNED_URL_TTL_SECONDS ?? 300);
    if (!Number.isInteger(ttl) || ttl < 60 || ttl > 3_600) {
      throw new ServiceUnavailableException(
        'S3_SIGNED_URL_TTL_SECONDS must be between 60 and 3600',
      );
    }

    const forcePathStyle = process.env.S3_FORCE_PATH_STYLE !== 'false';
    this.configuration = {
      bucket,
      region,
      ...(endpoint ? { endpoint } : {}),
      forcePathStyle,
      client: new S3Client({
        region,
        ...(endpoint ? { endpoint } : {}),
        forcePathStyle,
        credentials: { accessKeyId, secretAccessKey },
      }),
      signedUrlTtlSeconds: ttl,
    };
    return this.configuration;
  }

  createObjectUrl(key: string): string {
    const { bucket, region, endpoint, forcePathStyle } =
      this.getConfiguration();
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    let url: URL;

    if (endpoint) {
      url = new URL(endpoint);
      const basePath = url.pathname.replace(/\/+$/, '');
      if (!forcePathStyle) url.hostname = `${bucket}.${url.hostname}`;
      const objectPath = forcePathStyle
        ? `${encodeURIComponent(bucket)}/${encodedKey}`
        : encodedKey;
      url.pathname = `${basePath}/${objectPath}`;
      url.search = '';
      url.hash = '';
    } else {
      const hostname = forcePathStyle
        ? `s3.${region}.amazonaws.com`
        : `${bucket}.s3.${region}.amazonaws.com`;
      url = new URL(`https://${hostname}`);
      url.pathname = forcePathStyle
        ? `/${encodeURIComponent(bucket)}/${encodedKey}`
        : `/${encodedKey}`;
    }

    return url.toString();
  }

  async putObject(
    key: string,
    file: LessonAssetFile,
    contentType: string,
  ): Promise<void> {
    const { bucket, client } = this.getConfiguration();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentLength: file.size,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(key: string): Promise<void> {
    const { bucket, client } = this.getConfiguration();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async createDownloadUrl(
    key: string,
    contentType: string,
    fileName?: string,
  ): Promise<string> {
    const { bucket, client, signedUrlTtlSeconds } = this.getConfiguration();
    const responseContentDisposition = fileName
      ? `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`
      : 'inline';
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentType: contentType,
        ResponseContentDisposition: responseContentDisposition,
      }),
      { expiresIn: signedUrlTtlSeconds },
    );
  }
}
