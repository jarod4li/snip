import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { ALIAS_PATTERN, TABLE_NAME, linkKey } from "./shared";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const notFound = (code: string): APIGatewayProxyResultV2 => ({
  statusCode: 302,
  headers: { location: `/?missing=${encodeURIComponent(code)}`, "cache-control": "no-store" },
});

/**
 * GET /r/{code} -> 302 to the target URL.
 * The click counter is bumped atomically and returns the URL in the same round trip;
 * daily and per-country counters are updated in parallel.
 */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const code = event.pathParameters?.code ?? "";
  if (!ALIAS_PATTERN.test(code)) return notFound(code);

  let url: string;
  try {
    const res = await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: linkKey(code), SK: "META" },
        UpdateExpression: "ADD clicks :one",
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeValues: { ":one": 1 },
        ReturnValues: "ALL_NEW",
      }),
    );
    url = res.Attributes!.url as string;
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return notFound(code);
    throw err;
  }

  // CloudFront adds this header; it is absent when the API is called directly.
  const country = (event.headers["cloudfront-viewer-country"] ?? "XX").toUpperCase().slice(0, 2);
  const day = new Date().toISOString().slice(0, 10);
  const bump = (sk: string) =>
    ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: linkKey(code), SK: sk },
        UpdateExpression: "ADD #c :one",
        ExpressionAttributeNames: { "#c": "count" },
        ExpressionAttributeValues: { ":one": 1 },
      }),
    );
  // Analytics must never block the redirect.
  await Promise.allSettled([bump(`DAY#${day}`), bump(`COUNTRY#${country}`)]);

  return { statusCode: 302, headers: { location: url, "cache-control": "no-store" } };
}
