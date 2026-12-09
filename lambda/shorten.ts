import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { TABLE_NAME, generateCode, json, linkKey, validateAlias, validateUrl } from "./shared";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/** POST /api/links  { url, alias? }  ->  201 { code, url, createdAt } */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  let body: { url?: unknown; alias?: unknown };
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body;
    body = JSON.parse(raw || "{}");
  } catch {
    return json(400, { error: "request body must be JSON" });
  }

  const url = validateUrl(body.url);
  if ("error" in url) return json(400, url);
  const alias = validateAlias(body.alias);
  if ("error" in alias) return json(400, alias);

  const createdAt = new Date().toISOString();
  // A custom alias gets one attempt; a random code retries on the (very unlikely) collision.
  const attempts = alias.alias ? 1 : 3;

  for (let i = 0; i < attempts; i++) {
    const code = alias.alias ?? generateCode();
    try {
      await ddb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: { PK: linkKey(code), SK: "META", url: url.url, createdAt, clicks: 0 },
          ConditionExpression: "attribute_not_exists(PK)",
        }),
      );
      return json(201, { code, url: url.url, createdAt });
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
      if (alias.alias) return json(409, { error: "that alias is already taken" });
    }
  }
  return json(503, { error: "could not allocate a short code, please retry" });
}
