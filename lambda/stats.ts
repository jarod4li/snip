import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { ALIAS_PATTERN, TABLE_NAME, json, linkKey } from "./shared";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const DAYS = 30;

/** GET /api/links/{code}/stats -> link metadata, last 30 days of clicks, top countries. */
export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const code = event.pathParameters?.code ?? "";
  if (!ALIAS_PATTERN.test(code)) return json(404, { error: "link not found" });

  const items: Record<string, any>[] = [];
  let lastKey: Record<string, any> | undefined;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": linkKey(code) },
        ExclusiveStartKey: lastKey,
      }),
    );
    items.push(...(page.Items ?? []));
    lastKey = page.LastEvaluatedKey;
  } while (lastKey);

  const meta = items.find((i) => i.SK === "META");
  if (!meta) return json(404, { error: "link not found" });

  const byDay = new Map<string, number>();
  const countries: { country: string; clicks: number }[] = [];
  for (const item of items) {
    const sk = item.SK as string;
    if (sk.startsWith("DAY#")) byDay.set(sk.slice(4), item.count);
    else if (sk.startsWith("COUNTRY#")) countries.push({ country: sk.slice(8), clicks: item.count });
  }

  // Dense series so the chart has a bar (possibly zero) for every day.
  const daily: { date: string; clicks: number }[] = [];
  const today = new Date();
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const date = d.toISOString().slice(0, 10);
    daily.push({ date, clicks: byDay.get(date) ?? 0 });
  }
  countries.sort((a, b) => b.clicks - a.clicks);

  return json(200, {
    code,
    url: meta.url,
    createdAt: meta.createdAt,
    clicks: meta.clicks ?? 0,
    daily,
    countries: countries.slice(0, 10),
  });
}
