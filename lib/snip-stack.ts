import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";

/**
 *            ┌──────────────── CloudFront (one HTTPS domain) ────────────────┐
 *  browser ─▶│  /*      → S3 bucket (private, Origin Access Control)          │
 *            │  /api/*  → HTTP API → Lambda (shorten, stats) ─┐               │
 *            │  /r/*    → HTTP API → Lambda (redirect) ───────┴─▶ DynamoDB    │
 *            └───────────────────────────────────────────────────────────────┘
 */
export class SnipStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ── Data ──────────────────────────────────────────────────────────────
    // On-demand billing: $0 when idle. DESTROY so `cdk destroy` leaves nothing behind
    // (switch to RETAIN for anything holding real data).
    const table = new dynamodb.TableV2(this, "Links", {
      partitionKey: { name: "PK", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "SK", type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // ── Compute ───────────────────────────────────────────────────────────
    const fn = (name: string, description: string) =>
      new nodejs.NodejsFunction(this, `${name}Fn`, {
        entry: path.join(__dirname, "..", "lambda", `${name.toLowerCase()}.ts`),
        description,
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        memorySize: 256,
        timeout: cdk.Duration.seconds(5),
        environment: { TABLE_NAME: table.tableName },
        bundling: { minify: true, target: "node22" },
        logGroup: new logs.LogGroup(this, `${name}Logs`, {
          retention: logs.RetentionDays.TWO_WEEKS,
          removalPolicy: cdk.RemovalPolicy.DESTROY,
        }),
      });

    const shortenFn = fn("Shorten", "Create a short link");
    const redirectFn = fn("Redirect", "Resolve a short link and record the click");
    const statsFn = fn("Stats", "Return click analytics for a short link");

    // Least privilege: each function gets only the access it needs.
    table.grant(shortenFn, "dynamodb:PutItem");
    table.grant(redirectFn, "dynamodb:UpdateItem");
    table.grant(statsFn, "dynamodb:Query");

    // ── API ───────────────────────────────────────────────────────────────
    const api = new apigw.HttpApi(this, "Api", { description: "Snip URL shortener API" });
    api.addRoutes({
      path: "/api/links",
      methods: [apigw.HttpMethod.POST],
      integration: new HttpLambdaIntegration("ShortenInt", shortenFn),
    });
    api.addRoutes({
      path: "/api/links/{code}/stats",
      methods: [apigw.HttpMethod.GET],
      integration: new HttpLambdaIntegration("StatsInt", statsFn),
    });
    api.addRoutes({
      path: "/r/{code}",
      methods: [apigw.HttpMethod.GET],
      integration: new HttpLambdaIntegration("RedirectInt", redirectFn),
    });

    // Throttle the public API so a misbehaving client can't run up the bill.
    const stage = api.defaultStage!.node.defaultChild as apigw.CfnStage;
    stage.defaultRouteSettings = { throttlingRateLimit: 25, throttlingBurstLimit: 50 };

    // ── Frontend + CDN ────────────────────────────────────────────────────
    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // "https://abc123.execute-api.us-east-1.amazonaws.com" -> "abc123.execute-api.us-east-1.amazonaws.com"
    const apiDomain = cdk.Fn.select(2, cdk.Fn.split("/", api.apiEndpoint));
    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: new origins.HttpOrigin(apiDomain),
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      // Forwards viewer headers plus CloudFront-Viewer-Country (used for analytics),
      // but not Host, which API Gateway needs to be its own domain.
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    };

    const distribution = new cloudfront.Distribution(this, "Cdn", {
      comment: "Snip URL shortener",
      defaultRootObject: "index.html",
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      additionalBehaviors: { "/api/*": apiBehavior, "/r/*": apiBehavior },
    });

    new s3deploy.BucketDeployment(this, "DeploySite", {
      sources: [s3deploy.Source.asset(path.join(__dirname, "..", "web"))],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ["/*"],
    });

    // ── Outputs ───────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, "SiteUrl", { value: `https://${distribution.distributionDomainName}` });
    new cdk.CfnOutput(this, "ApiEndpoint", { value: api.apiEndpoint });
    new cdk.CfnOutput(this, "TableName", { value: table.tableName });
  }
}
