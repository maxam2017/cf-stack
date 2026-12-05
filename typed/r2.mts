import { randomUUID } from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import type {
  ServiceInputTypes,
  ServiceOutputTypes,
  S3ServiceException,
  S3ClientResolvedConfig,
} from "@aws-sdk/client-s3";
import type { Command } from "@smithy/types";
import { StackError } from "./errors.mjs";
import { setTimeout as delay } from "node:timers/promises";

// Probe only our own unique object. Never touch production.tfstate or its lock.
export async function verifyR2({
  account,
  bucket,
  accessKeyId,
  secretAccessKey,
  client: injected,
}: {
  account: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  client?: Pick<S3Client, "send">;
}) {
  const client =
    injected ??
    new S3Client({
      region: "auto",
      endpoint: `https://${account}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  const key = `.cf-stack-probe/${randomUUID()}.tflock`;
  const body = randomUUID();
  const send = async <Input extends ServiceInputTypes, Output extends ServiceOutputTypes>(
    command: Command<ServiceInputTypes, Input, ServiceOutputTypes, Output, S3ClientResolvedConfig>,
  ): Promise<Output> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await client.send(command, { abortSignal: AbortSignal.timeout(20_000) });
      } catch (error) {
        if (
          ![401, 403].includes((error as S3ServiceException).$metadata?.httpStatusCode ?? 0) ||
          attempt >= 4
        )
          throw error;
        await delay(500 * 2 ** attempt); // Bound propagation retries for newly minted credentials.
      }
    }
  };
  let created = false;
  try {
    await send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, IfNoneMatch: "*" }));
    created = true;
    const read = await send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if ((await read.Body?.transformToString()) !== body) throw new Error("read mismatch");
    let rejected = false;
    try {
      await send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: "must-not-overwrite",
          IfNoneMatch: "*",
        }),
      );
    } catch (error) {
      if (
        (error as S3ServiceException).$metadata?.httpStatusCode === 412 ||
        (error as Error).name === "PreconditionFailed"
      )
        rejected = true;
      else throw error;
    }
    if (!rejected) throw new Error("conditional create was not rejected");
  } catch {
    throw new StackError(
      "R2_LOCK_PROBE_FAILED",
      "R2 read/write or conditional-create verification failed. State locking was not disabled. Check token scope/propagation and retry setup.",
      {
        exitCode: 6,
        retryable: true,
        guide: "state",
      },
    );
  } finally {
    try {
      if (created) await send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch {
      // An orphaned probe needs recovery even when the original probe failed.
      // eslint-disable-next-line no-unsafe-finally
      throw new StackError(
        "R2_PROBE_CLEANUP_FAILED",
        "A disposable probe object could not be removed. Review .cf-stack-probe/ in the state bucket; do not touch the actual state or lock.",
        { exitCode: 6, retryable: true, guide: "state" },
      );
    } finally {
      if (!injected && client instanceof S3Client) client.destroy();
    }
  }
}
