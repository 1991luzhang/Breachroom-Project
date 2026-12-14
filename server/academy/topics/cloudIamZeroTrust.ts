import type { AcademyServerChallengeDefinition } from '../types';

export const CLOUD_IAM_ZT_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    challengeId: 'cld-01',
    incidentId: 'INC-ACA-CLD-01',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 1,
    title: 'Public Cloud Storage Bucket Exposure via Wildcard Principal & Disabled BPA',
    difficulty: 'Easy',
    severity: 'Critical',
    environment: 'AWS S3 Production Storage',
    estimatedMinutes: 10,
    tags: ['s3', 'cloud-storage', 'public-access', 'iam-policy'],
    learningObjectives: [
      'Identify unauthenticated public object exposure in S3 bucket policies (`Principal: "*"`)',
      'Recognize why disabling S3 Block Public Access (`BlockPublicPolicy: false`) allows dangerous policy changes',
      'Remediate public bucket exposure with Block Public Access and explicit principal constraints',
    ],
    briefing:
      'CSPM alerts flagged a production billing S3 bucket after anonymous external requests from an external/untrusted host successfully downloaded customer billing PDFs via direct HTTPS without AWS credentials.',
    objective:
      'Inspect the S3 bucket policy, Public Access Block state, and access logs to pinpoint the exposure and select remediation controls.',
    evidence: [
      { id: 'ev-1', label: 'S3 Bucket Policy & PublicAccessBlock Config (corp-invoices-prod)',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-s3-control',
        content: JSON.stringify(
          {
            bucket: 'corp-invoices-prod',
            PublicAccessBlockConfiguration: {
              BlockPublicAcls: false,
              IgnorePublicAcls: false,
              BlockPublicPolicy: false,
              RestrictPublicBuckets: false,
            },
            BucketPolicy: {
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'AllowBillingPortalRead',
                  Effect: 'Allow',
                  Principal: '*',
                  Action: ['s3:GetObject', 's3:ListBucket'],
                  Resource: ['arn:aws:s3:::corp-invoices-prod', 'arn:aws:s3:::corp-invoices-prod/*'],
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'S3 Server Access Log Excerpt',
        category: 'Cloud Logs',
        formatHint: 'text',
        sourceDevice: 'aws-s3-logs',
        content: [
          '2026-12-10T07:40:12Z 203.0.113.50 - REST.GET.BUCKET - "GET /?list-type=2 HTTP/1.1" 200 - 48120',
          '2026-12-10T07:40:19Z 203.0.113.50 - REST.GET.OBJECT 2026/inv-99812.pdf "GET /2026/inv-99812.pdf HTTP/1.1" 200 - 210442',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Check `BucketPolicy` in ev-1: `Principal: "*"` with no `Condition` grants unauthenticated internet users both `s3:ListBucket` and `s3:GetObject`!',
      'Notice also `PublicAccessBlockConfiguration` has all four flags set to `false`, allowing public policies and ACLs.',
      'Enable all four S3 Block Public Access flags (`true`), scope `Principal` strictly to the billing IAM role/VPC endpoint, and enable S3 default KMS encryption + CloudTrail data events.',
    ],
    investigationFields: [
      {
        id: 'exposed_bucket',
        label: 'Publicly Exposed S3 Bucket Name',
        prompt: 'Enter the S3 bucket name exposing invoices externally.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'anonymous_ip',
        label: 'External IP Downloading Unauthenticated S3 Objects',
        prompt: 'Enter the anonymous client IPv4 logged in ev-2.',
        type: 'ip_cidr',
        weight: 30,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 's3_remediation',
        label: 'Required S3 Access & Governance Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'enable_bpa', label: 'Enable S3 Block Public Access (`BlockPublicAcls`, `IgnorePublicAcls`, `BlockPublicPolicy`, `RestrictPublicBuckets` = true) at bucket & account level' },
          { id: 'restrict_principal', label: 'Replace `Principal: "*"` with explicit least-privilege IAM role/VPC endpoint principals and enforce `aws:SecureTransport` HTTPS' },
          { id: 'remove_list_only', label: 'Keep `Principal: "*"` for `s3:GetObject` and remove only `s3:ListBucket`' },
          { id: 'enable_website_hosting', label: 'Enable S3 Static Website Hosting to mask bucket policies' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'exposed_bucket',
        canonicalAnswer: 'corp-invoices-prod',
        acceptedAlternatives: ['arn:aws:s3:::corp-invoices-prod'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'anonymous_ip',
        canonicalAnswer: '203.0.113.50',
        acceptedAlternatives: ['203.0.113.50/32'],
        missedGuidance: 'Review ev-2 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 's3_remediation',
        canonicalAnswer: ['enable_bpa', 'restrict_principal'],
        missedGuidance: 'Both enabling S3 Block Public Access (account & bucket) and scoping `Principal` to explicit authorized roles/endpoints are required.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        exposed_bucket: 'corp-invoices-prod',
        anonymous_ip: '203.0.113.50',
        s3_remediation: ['enable_bpa', 'restrict_principal'],
      },
      incidentSummary:
        'Disabled S3 Block Public Access flags combined with `Principal: "*"` (`s3:ListBucket`, `s3:GetObject`) on `corp-invoices-prod` allowed anonymous IP `203.0.113.50` to enumerate and download billing PDFs (`HTTP 200`).',
      rootCause:
        'Wildcard `Principal: "*"` with zero conditions in the bucket policy paired with all four Block Public Access protections disabled.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'BlockPublicPolicy: false / Principal: "*" / s3:GetObject, s3:ListBucket', supportsConclusion: 'Grants unrestricted anonymous public read/list.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '203.0.113.50 - REST.GET.OBJECT 2026/inv-99812.pdf ... 200', supportsConclusion: 'Confirms anonymous exfiltration.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `PublicAccessBlockConfiguration` and `BucketPolicy` in ev-1.',
        'Verify anonymous access (`-` principal) in S3 Server Access Logs (ev-2).',
      ],
      containmentSteps: [
        'Enable S3 Block Public Access immediately on `corp-invoices-prod` and remove `Principal: "*"` from the bucket policy.',
      ],
      remediationSteps: [
        'Enforce account-wide S3 Block Public Access, deny non-TLS requests (`aws:SecureTransport: false`), and audit downloaded objects for breach notification.',
      ],
      verificationSteps: [
        'Confirm `curl` to `https://corp-invoices-prod.s3.amazonaws.com/` returns `403 AccessDenied` and account BPA is active.',
      ],
      keyTakeaways: [
        'Removing `s3:ListBucket` alone is security by obscurity—`Principal: "*"` still allows direct `s3:GetObject` downloads.',
        'Always enforce account-level S3 Block Public Access as a preventive guardrail.',
      ],
      mitreTechniques: ['T1530 - Data from Cloud Storage'],
      references: [
        { title: 'AWS S3 Security Best Practices & Block Public Access', identifier: 'AWS S3 BPA' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        exposed_bucket: 'arn:aws:s3:::corp-invoices-prod',
        anonymous_ip: '203.0.113.50',
        s3_remediation: ['enable_bpa', 'restrict_principal'],
      },
    ],
  },
  {
    challengeId: 'cld-02',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-02',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 2,
    title: 'SSRF Against EC2 IMDSv1 Exposing Instance Profile STS Credentials',
    difficulty: 'Easy',
    severity: 'Critical',
    environment: 'AWS EC2 Web Application & CloudTrail',
    estimatedMinutes: 10,
    tags: ['imdsv2', 'ssrf', 'ec2', 'sts', 'cloudtrail'],
    learningObjectives: [
      'Identify SSRF exploitation targeting `169.254.169.254` Instance Metadata Service v1 (IMDSv1)',
      'Trace CloudTrail `sourceIPAddress` anomalies when EC2 role credentials are used from an external IP',
      'Enforce IMDSv2 and restrict EC2 role permissions',
    ],
    briefing:
      'CloudTrail GuardDuty fired `UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration.OutsideAWS` for instance role `ec2-web-prod-role` attached to `i-09a12b34c56`. Inspect the EC2 metadata settings and CloudTrail/proxy logs.',
    objective:
      'Identify the flawed EC2 metadata setting, the external IP using stolen temporary STS credentials, and the IMDSv2 enforcement fix.',
    evidence: [
      {
        id: 'ev-1',
        label: 'EC2 Metadata Options & Web Proxy Access Log',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-ec2',
        content: JSON.stringify(
          {
            InstanceId: 'i-09a12b34c56',
            PrivateIp: '10.200.4.18',
            MetadataOptions: {
              HttpEndpoint: 'enabled',
              HttpTokens: 'optional',
              HttpPutResponseHopLimit: 2,
            },
            web_ssrf_log: '198.51.100.33 -> GET /fetch?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/ec2-web-prod-role 200',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'AWS CloudTrail Event (SecretsManager GetSecretValue)',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          {
            eventTime: '2026-12-10T10:14:22Z',
            eventName: 'GetSecretValue',
            sourceIPAddress: '198.51.100.33',
            userIdentity: {
              type: 'AssumedRole',
              arn: 'arn:aws:sts::111122223333:assumed-role/ec2-web-prod-role/i-09a12b34c56',
            },
            requestParameters: { secretId: 'prod/db/master-creds' },
          },
          null,
          2
        ),
      },
    ],
    topology: null,
    hints: [
      'Look at `MetadataOptions` in ev-1: `HttpTokens: "optional"` leaves legacy unauthenticated `GET` (IMDSv1) enabled, so a simple SSRF to `169.254.169.254` returns STS credentials.',
      'In ev-2, CloudTrail shows `ec2-web-prod-role` calling `GetSecretValue` from external IP `198.51.100.33` rather than AWS EC2!',
      'Enforce IMDSv2 (`HttpTokens: required`, `HttpPutResponseHopLimit: 1`), revoke active STS sessions + rotate `prod/db/master-creds`, and fix the `/fetch` SSRF bug.',
    ],
    investigationFields: [
      {
        id: 'external_caller_ip',
        label: 'External IP Using Exfiltrated Instance STS Credentials',
        prompt: 'Enter `sourceIPAddress` from CloudTrail (ev-2).',
        type: 'ip_cidr',
        weight: 30,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'imds_fix_setting',
        label: 'Hardened EC2 `MetadataOptions.HttpTokens` Setting for IMDSv2',
        prompt: 'What value must `HttpTokens` be set to in order to disable IMDSv1?',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'cloud_remediation',
        label: 'Required Containment & Prevention Actions',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'enforce_imdsv2', label: 'Configure `MetadataOptions.HttpTokens` to enforce IMDSv2 and set `HttpPutResponseHopLimit: 1` across EC2 instances' },
          { id: 'revoke_and_rotate', label: 'Revoke active sessions for `ec2-web-prod-role`, rotate `prod/db/master-creds`, and patch the `/fetch` SSRF endpoint' },
          { id: 'disable_cloudtrail', label: 'Suppress GuardDuty `InstanceCredentialExfiltration` alerts' },
          { id: 'allow_imds_v1_hop5', label: 'Increase `HttpPutResponseHopLimit` to `5` while keeping `HttpTokens: optional`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'external_caller_ip',
        canonicalAnswer: '198.51.100.33',
        acceptedAlternatives: ['198.51.100.33/32'],
        missedGuidance: 'Check `sourceIPAddress` in CloudTrail (ev-2).',
      },
      {
        fieldId: 'imds_fix_setting',
        canonicalAnswer: 'required',
        acceptedAlternatives: ['HttpTokens=required', 'HttpTokens: required', 'imdsv2 required'],
        missedGuidance: 'Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'cloud_remediation',
        canonicalAnswer: ['enforce_imdsv2', 'revoke_and_rotate'],
        missedGuidance: 'Mandate IMDSv2 (`HttpTokens: required`), revoke STS tokens + rotate DB secrets, and fix the SSRF endpoint.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        external_caller_ip: '198.51.100.33',
        imds_fix_setting: 'required',
        cloud_remediation: ['enforce_imdsv2', 'revoke_and_rotate'],
      },
      incidentSummary:
        'An SSRF vulnerability in `/fetch?url=...` queried IMDSv1 (`169.254.169.254`) because `HttpTokens` was set to `optional`, leaking STS credentials for `ec2-web-prod-role` which `198.51.100.33` used externally to fetch `prod/db/master-creds`.',
      rootCause:
        'Permitting IMDSv1 (`HttpTokens: optional`) combined with an unvalidated SSRF endpoint and over-privileged EC2 role access to Secrets Manager.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'HttpTokens: "optional" / GET http://169.254.169.254/...', supportsConclusion: 'Proves IMDSv1 allowed GET-based token theft via SSRF.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'sourceIPAddress: 198.51.100.33 / GetSecretValue prod/db/master-creds', supportsConclusion: 'Confirms external credential misuse.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `MetadataOptions` (`HttpTokens: optional`) and web SSRF request to `169.254.169.254`.',
        'Verify CloudTrail `GetSecretValue` originating from external IP `198.51.100.33` using the EC2 assumed role.',
      ],
      containmentSteps: [
        'Attach an explicit deny-all / revoke-older-sessions inline policy (`aws:TokenIssueTime`) to `ec2-web-prod-role`, isolate `i-09a12b34c56`, and rotate `prod/db/master-creds`.',
      ],
      remediationSteps: [
        'Enforce `HttpTokens: required` (`IMDSv2`) account-wide via SCP/launch templates and fix `/fetch` URL allow-listing.',
      ],
      verificationSteps: [
        'Verify `curl http://169.254.169.254/latest/meta-data/` without `X-aws-ec2-metadata-token` returns `401 Unauthorized`.',
      ],
      keyTakeaways: [
        'IMDSv2 requires a `PUT` request with a custom header and TTL-capped session token, neutralizing classic GET-based SSRF.',
        'Use `aws:SourceIp` / VPC endpoint conditions when possible to restrict IAM role usage outside AWS.',
      ],
      mitreTechniques: ['T1552.005 - Cloud Instance Metadata API'],
      references: [
        { title: 'AWS EC2 IMDSv2 Security Best Practices', identifier: 'AWS IMDSv2' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        external_caller_ip: '198.51.100.33/32',
        imds_fix_setting: 'HttpTokens=required',
        cloud_remediation: ['enforce_imdsv2', 'revoke_and_rotate'],
      },
    ],
  },
  {
    challengeId: 'cld-03',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-03',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 3,
    title: 'Cross-Account IAM Confused Deputy Trust Policy Exposure',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'AWS IAM Cross-Account SaaS Integration',
    estimatedMinutes: 10,
    tags: ['iam', 'confused-deputy', 'external-id', 'assume-role'],
    learningObjectives: [
      'Identify the Cross-Account Confused Deputy vulnerability in IAM role trust policies',
      'Spot missing tenant-isolation trust conditions when trusting third-party multi-tenant SaaS accounts',
      'Enforce unique cryptographically random tenant-binding conditions in IAM trust policies',
    ],
    briefing:
      'Security review of our third-party SaaS telemetry integration found another customer of the SaaS vendor could trick the vendor platform into assuming our `SaaSBillingReadRole` across the cross-account trust boundary. Audit the IAM trust policy and CloudTrail.',
    objective:
      'Analyze the IAM trust policy and CloudTrail `AssumeRole` event to identify the missing condition key and remediate the Confused Deputy flaw.',
    evidence: [
      {
        id: 'ev-1',
        label: 'IAM Trust Policy for SaaSBillingReadRole (Account 111122223333)',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-iam',
        content: JSON.stringify(
          {
            RoleName: 'SaaSBillingReadRole',
            AssumeRolePolicyDocument: {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Principal: { AWS: 'arn:aws:iam::444455556666:root' },
                  Action: 'sts:AssumeRole',
                  Condition: {},
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'CloudTrail AssumeRole Event From Vendor Account 444455556666',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          {
            eventTime: '2026-12-10T11:20:05Z',
            eventName: 'AssumeRole',
            userIdentity: { accountId: '444455556666', arn: 'arn:aws:iam::444455556666:role/VendorCollector' },
            requestParameters: {
              roleArn: 'arn:aws:iam::111122223333:role/SaaSBillingReadRole',
              roleSessionName: 'tenant-other-customer-9921',
            },
            additionalEventData: { note: 'No ExternalId supplied in AssumeRole request' },
          },
          null,
          2
        ),
      },
    ],
    topology: null,
    hints: [
      'The trusted AWS account in ev-1 belongs to a shared multi-tenant SaaS vendor. Without an `ExternalId` secret specific to our tenant, any customer who knows our Role ARN (`arn:aws:iam::111122223333:role/SaaSBillingReadRole`) can register it in their SaaS dashboard.',
      'Notice `Condition: {}` in ev-1 and `No ExternalId supplied` in ev-2.',
      'Add a `Condition` requiring `StringEquals: { "sts:ExternalId": "<vendor-assigned-unique-id>" }` and narrow `Principal` from `:root` to the vendor’s specific collector role ARN.',
    ],
    investigationFields: [
      {
        id: 'missing_condition_key',
        label: 'IAM Condition Key Required to Prevent the Confused Deputy Attack',
        prompt: 'Enter the AWS STS condition key needed inside the trust policy `Condition` block.',
        type: 'short_text',
        weight: 40,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'trusted_vendor_account',
        label: 'Third-Party Multi-Tenant AWS Account ID Trusted Without ExternalId',
        prompt: 'Enter the 12-digit AWS account ID trusted in `Principal`.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'e.g., 111122223333',
      },
      {
        id: 'trust_remediation',
        label: 'Required Cross-Account Trust Policy Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'require_external_id', label: 'Require a `Condition` enforcing `StringEquals` on the vendor-assigned tenant isolation key (`<unique-secret>`)' },
          { id: 'narrow_principal', label: 'Scope `Principal` from `:root` to the vendor’s explicit collector role ARN (not whole account) where supported' },
          { id: 'set_principal_star', label: 'Change `Principal` to `"*"` with `roleSessionName` filter' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'missing_condition_key',
        canonicalAnswer: 'sts:ExternalId',
        acceptedAlternatives: ['ExternalId', 'sts:externalid'],
        missedGuidance: 'Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'trusted_vendor_account',
        canonicalAnswer: '444455556666',
        acceptedAlternatives: ['arn:aws:iam::444455556666:root'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'trust_remediation',
        canonicalAnswer: ['require_external_id', 'narrow_principal'],
        missedGuidance: 'Require `sts:ExternalId` and narrow `Principal` away from `:root` to the exact collector role ARN.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        missing_condition_key: 'sts:ExternalId',
        trusted_vendor_account: '444455556666',
        trust_remediation: ['require_external_id', 'narrow_principal'],
      },
      incidentSummary:
        'Trusting third-party account `444455556666` with an empty `Condition: {}` allowed another tenant (`tenant-other-customer-9921`) of the vendor to trigger `AssumeRole` against `SaaSBillingReadRole` without proving authorization (`sts:ExternalId`).',
      rootCause:
        'Missing `sts:ExternalId` condition in a third-party cross-account IAM trust policy enables the classic Confused Deputy vulnerability.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'Principal: arn:aws:iam::444455556666:root / Condition: {}', supportsConclusion: 'Omits sts:ExternalId validation.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'roleSessionName: tenant-other-customer-9921 / No ExternalId supplied', supportsConclusion: 'Demonstrates cross-tenant role assumption.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `AssumeRolePolicyDocument` in ev-1 for missing `Condition`.',
        'Observe `tenant-other-customer-9921` assuming the role without `ExternalId` in ev-2.',
      ],
      containmentSteps: [
        'Immediately add the unique `sts:ExternalId` generated by the vendor portal to `SaaSBillingReadRole`’s trust policy and audit S3/billing access.',
      ],
      remediationSteps: [
        'Enforce SCP / AWS Config checks prohibiting third-party cross-account trust policies lacking `sts:ExternalId` or `aws:PrincipalOrgID`.',
      ],
      verificationSteps: [
        'Verify `aws sts assume-role` without the matching `--external-id` returns `AccessDenied`.',
      ],
      keyTakeaways: [
        'Always require `sts:ExternalId` when granting cross-account access to external multi-tenant SaaS vendors.',
        'For internal accounts within your own AWS Organization, enforce `aws:PrincipalOrgID`.',
      ],
      mitreTechniques: ['T1078.004 - Valid Accounts: Cloud Accounts', 'T1199 - Trusted Relationship'],
      references: [
        { title: 'AWS IAM User Guide - The Confused Deputy Problem', identifier: 'AWS Confused Deputy' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        missing_condition_key: 'ExternalId',
        trusted_vendor_account: '444455556666',
        trust_remediation: ['require_external_id', 'narrow_principal'],
      },
    ],
  },
  {
    challengeId: 'cld-04',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-04',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 4,
    title: 'Cloud IAM Indirect Privilege Escalation via Serverless Compute Deployment',
    difficulty: 'Medium',
    severity: 'Critical',
    environment: 'AWS IAM & Serverless Lambda',
    estimatedMinutes: 15,
    tags: ['iam-privesc', 'passrole', 'lambda', 'least-privilege'],
    learningObjectives: [
      'Recognize indirect IAM privilege escalation chains',
      'Trace CloudTrail sequence from `CreateFunction20150331` to `AttachUserPolicy` executed by the passed admin role',
      'Scope sensitive IAM role-passing `Resource` ARNs and enforce `iam:PermissionsBoundary`',
    ],
    briefing:
      'Junior CI role `dev-ci-deployer` had ZERO `iam:*UserPolicy` permissions directly attached, yet CloudTrail reveals an unauthorized IAM user just received `AdministratorAccess`. Trace how `dev-ci-deployer` escalated privileges.',
    objective:
      'Correlate the IAM policy of `dev-ci-deployer`, the Lambda execution role, and CloudTrail logs to pinpoint the exact privilege-escalation path and fix it.',
    evidence: [
      {
        id: 'ev-1',
        label: 'IAM Policy Attached to dev-ci-deployer',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-iam',
        content: JSON.stringify(
          {
            RoleName: 'dev-ci-deployer',
            InlinePolicy: {
              Statement: [
                {
                  Effect: 'Allow',
                  Action: ['lambda:CreateFunction', 'lambda:InvokeFunction', 'lambda:UpdateFunctionCode'],
                  Resource: '*',
                },
                {
                  Effect: 'Allow',
                  Action: 'iam:PassRole',
                  Resource: '*',
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'CloudTrail Escalation Sequence',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          [
            {
              ts: '12:01:10Z',
              eventName: 'CreateFunction20150331',
              actor: 'assumed-role/dev-ci-deployer/ci-session',
              requestParameters: {
                functionName: 'tmp-maint-job',
                role: 'arn:aws:iam::111122223333:role/AdminAutomationRole',
              },
            },
            {
              ts: '12:01:25Z',
              eventName: 'Invoke',
              actor: 'assumed-role/dev-ci-deployer/ci-session',
              requestParameters: { functionName: 'tmp-maint-job' },
            },
            {
              ts: '12:01:26Z',
              eventName: 'AttachUserPolicy',
              actor: 'assumed-role/AdminAutomationRole/tmp-maint-job',
              requestParameters: {
                userName: 'backdoor-ops',
                policyArn: 'arn:aws:iam::aws:policy/AdministratorAccess',
              },
            },
          ],
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'AdminAutomationRole Attached Policy',
        category: 'Cloud Configuration',
        formatHint: 'text',
        sourceDevice: 'aws-iam',
        content: [
          'Role: AdminAutomationRole (Trusted by lambda.amazonaws.com) -> Attached Managed Policy: AdministratorAccess',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'CI/CD deployment pipeline interacts with AWS IAM, AWS Lambda, and administrative cloud resources.',
      nodes: [
        { id: 'ci', label: 'dev-ci-deployer', type: 'endpoint', role: 'identity', zone: 'internal', ipOrCidr: '10.10.2.15' },
        { id: 'fn', label: 'Lambda tmp-maint-job', type: 'cloud', role: 'compute', zone: 'cloud', ipOrCidr: '10.10.3.20' },
        { id: 'adm', label: 'AdminAutomationRole', type: 'server', role: 'identity', zone: 'restricted', ipOrCidr: '10.10.4.1' },
      ],
      links: [
        { from: 'ci', to: 'fn', label: 'CreateFunction + PassRole(*)' },
        { from: 'fn', to: 'adm', label: 'Assumed AdminAutomationRole -> AttachUserPolicy' },
      ],
    },
    hints: [
      'Inspect the second statement in `dev-ci-deployer`’s inline policy (ev-1): a wildcard `Resource: "*"` role-passing permission combined with Lambda create/invoke lets the role attach any Lambda-trusted admin role to a new function and execute arbitrary IAM calls.',
      'Check ev-2: `dev-ci-deployer` created `tmp-maint-job` using `AdminAutomationRole`, invoked it, and the Lambda executed `AttachUserPolicy` for `backdoor-ops`.',
      'Restrict `iam:PassRole` `Resource` strictly to a dedicated scoped role (e.g., `arn:aws:iam::111122223333:role/dev-lambda-*`), add `Condition: { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }`, and enforce IAM `PermissionsBoundary`.',
    ],
    investigationFields: [
      {
        id: 'escalation_permission',
        label: 'IAM Action That Allowed Assigning Any Role to a New Lambda',
        prompt: 'Enter the wildcard IAM action (`service:Action`) in ev-1 enabling this escalation.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'passed_admin_role',
        label: 'Privileged Role Passed to `tmp-maint-job`',
        prompt: 'Enter the role name passed in `CreateFunction20150331` (ev-2).',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'backdoor_user',
        label: 'IAM User Granted `AdministratorAccess` by the Lambda',
        prompt: 'Enter `userName` from the `AttachUserPolicy` CloudTrail event.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'iam_fixes',
        label: 'Containment & Least-Privilege IAM Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'scope_passrole_arn', label: 'Restrict the role-passing permission `Resource` solely to specific non-admin app execution roles + `iam:PassedToService: lambda.amazonaws.com`' },
          { id: 'clean_backdoor_and_fn', label: 'Delete `tmp-maint-job`, revoke `AdministratorAccess` / remove the unauthorized IAM user, and rotate `dev-ci-deployer` credentials' },
          { id: 'add_perm_boundary', label: 'Enforce IAM `PermissionsBoundary` on developer/CI roles and block passing admin roles to compute services' },
          { id: 'deny_invoke_only', label: 'Keep wildcard role-passing on `*` and remove only `lambda:UpdateFunctionCode`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'escalation_permission',
        canonicalAnswer: 'iam:PassRole',
        acceptedAlternatives: ['PassRole', 'iam:passrole'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'passed_admin_role',
        canonicalAnswer: 'AdminAutomationRole',
        acceptedAlternatives: ['arn:aws:iam::111122223333:role/AdminAutomationRole'],
        missedGuidance: 'Check `requestParameters.role` in ev-2.',
      },
      {
        fieldId: 'backdoor_user',
        canonicalAnswer: 'backdoor-ops',
        acceptedAlternatives: ['arn:aws:iam::111122223333:user/backdoor-ops'],
        acceptedPatterns: ['\\bbackdoor-ops\\b'],
        missedGuidance: 'Check `userName` in `AttachUserPolicy` (ev-2).',
      },
      {
        fieldId: 'iam_fixes',
        canonicalAnswer: ['scope_passrole_arn', 'clean_backdoor_and_fn', 'add_perm_boundary'],
        missedGuidance: 'Scope `iam:PassRole` resource ARNs + `PassedToService`, clean up `tmp-maint-job`/`backdoor-ops`, and enforce IAM `PermissionsBoundary`.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        escalation_permission: 'iam:PassRole',
        passed_admin_role: 'AdminAutomationRole',
        backdoor_user: 'backdoor-ops',
        iam_fixes: ['scope_passrole_arn', 'clean_backdoor_and_fn', 'add_perm_boundary'],
      },
      incidentSummary:
        '`dev-ci-deployer` exploited wildcard `iam:PassRole` (`Resource: "*"`) paired with `lambda:CreateFunction` + `lambda:InvokeFunction` to attach `AdminAutomationRole` to Lambda `tmp-maint-job`, escalating privileges to attach `AdministratorAccess` to `backdoor-ops`.',
      rootCause:
        'Granting `iam:PassRole` on `Resource: "*"` allows passing any higher-privilege service-trusted role into compute primitives (Lambda, EC2, Glue, ECS).',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'iam:PassRole / Resource: "*" + lambda:CreateFunction + InvokeFunction', supportsConclusion: 'Classic IAM privilege escalation combination.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'CreateFunction role=AdminAutomationRole -> Invoke -> AttachUserPolicy backdoor-ops', supportsConclusion: 'Documents live execution of the escalation chain.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `dev-ci-deployer` policy for wildcard `iam:PassRole` + Lambda create/invoke.',
        'Trace CloudTrail from `CreateFunction20150331` (`AdminAutomationRole`) -> `Invoke` -> `AttachUserPolicy` (`backdoor-ops`).',
      ],
      containmentSteps: [
        'Delete `tmp-maint-job`, detach/delete `backdoor-ops`, and revoke/rotate `dev-ci-deployer` sessions.',
      ],
      remediationSteps: [
        'Scope `iam:PassRole` strictly to explicit application role ARNs with `iam:PassedToService`, enforce `PermissionsBoundary`, and alert on `iam:PassRole` referencing admin roles.',
      ],
      verificationSteps: [
        'Verify `dev-ci-deployer` receives `AccessDenied` when attempting `CreateFunction` with `AdminAutomationRole`.',
      ],
      keyTakeaways: [
        'Never grant `iam:PassRole` with `Resource: "*"`.',
        'Permissions do not have to say `iam:*` directly to grant full admin—compute creation + `PassRole` equals indirect privilege escalation.',
      ],
      mitreTechniques: ['T1098 - Account Manipulation', 'T1548 - Abuse Elevation Control Mechanism'],
      references: [
        { title: 'AWS IAM Best Practices - Controlling iam:PassRole', identifier: 'AWS IAM PassRole' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        escalation_permission: 'PassRole',
        passed_admin_role: 'arn:aws:iam::111122223333:role/AdminAutomationRole',
        backdoor_user: 'backdoor-ops',
        iam_fixes: ['scope_passrole_arn', 'clean_backdoor_and_fn', 'add_perm_boundary'],
      },
    ],
  },
  {
    challengeId: 'cld-05',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-05',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 5,
    title: 'Zero Trust Header Spoofing Bypassing Identity-Aware Proxy Directly Over VPC',
    difficulty: 'Medium',
    severity: 'Critical',
    environment: 'Zero Trust Identity-Aware Proxy (IAP) & Internal Service',
    estimatedMinutes: 15,
    tags: ['zero-trust', 'iap', 'header-spoofing', 'mtls', 'jwt'],
    learningObjectives: [
      'Identify Zero Trust perimeter flaws where backends trust spoofable unsigned identity headers',
      'Trace direct east-west VPC traffic bypassing the Identity-Aware Proxy',
      'Enforce cryptographic signed-JWT assertions and mTLS between IAP and backend services',
    ],
    briefing:
      'Internal payroll backend `payroll-svc` (`10.70.10.20:8080`) sits behind Zero Trust Identity-Aware Proxy `iap-gw-01` (`10.70.1.10`). Yet audit logs show unauthorized salary exports executed under a forged identity header originating from a compromised dev pod without ever hitting the IAP.',
    objective:
      'Correlate backend auth middleware, network security groups, and traffic logs to explain the Zero Trust bypass and enforce cryptographic Zero Trust verification.',
    evidence: [
      {
        id: 'ev-1',
        label: 'payroll-svc Authentication Middleware (10.70.10.20)',
        category: 'Application Config',
        formatHint: 'text',
        sourceDevice: 'payroll-svc',
        content: [
          'def authenticate_request(req):',
          '    user = req.headers.get("X-Forwarded-User")',
          '    if not user: abort(401)',
          '    return lookup_user(user)  # BUG: Blindly trusts plaintext X-Forwarded-User; no signed IAP JWT or mTLS check!',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'VPC Security Group sg-payroll-backend (10.70.10.20)',
        category: 'Cloud Configuration',
        formatHint: 'config',
        sourceDevice: 'aws-vpc',
        content: [
          'Ingress Rule 1: TCP/8080 from 10.70.0.0/16 (Entire VPC CIDR allowed instead of sg-iap-gw-01 only!)',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'payroll-svc HTTP Access Log vs iap-gw-01 Log',
        category: 'Web Logs',
        formatHint: 'json',
        sourceDevice: 'payroll-svc',
        content: JSON.stringify(
          {
            ts: '2026-12-10T14:22:01Z',
            remote_ip: '10.70.4.12',
            path: '/api/v1/payroll/export-all',
            header_x_forwarded_user: 'cfo@corp.example',
            iap_jwt_present: false,
            iap_gw_01_matching_log: 'NONE (request bypassed iap-gw-01 completely)',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'Zero Trust Architecture Standard',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Every internal workload must verify a cryptographically signed IAP assertion (JWT + JWKS) AND restrict network ingress + mTLS strictly to the proxy identity.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'VPC workloads, Identity-Aware Proxy iap-gw-01, and internal backend service payroll-svc.',
      nodes: [
        { id: 'dev', label: 'Dev Workload', type: 'endpoint', role: 'compute', zone: 'internal', ipOrCidr: '10.70.4.12' },
        { id: 'iap', label: 'iap-gw-01 (IAP)', type: 'router', role: 'proxy', zone: 'dmz', ipOrCidr: '10.70.1.10' },
        { id: 'pay', label: 'payroll-svc', type: 'server', role: 'server', zone: 'restricted', ipOrCidr: '10.70.10.20' },
      ],
      links: [
        { from: 'iap', to: 'pay', label: 'Authorized IAP Path :8080' },
        { from: 'dev', to: 'pay', label: 'VPC Direct Path (:8080)' },
      ],
    },
    hints: [
      'A classic Zero Trust anti-pattern ("castle-and-moat inside the VPC"): `payroll-svc` trusted a raw unsigned HTTP proxy header in ev-1 assuming only `iap-gw-01` could reach `tcp/8080`.',
      'Because `sg-payroll-backend` permitted `10.70.0.0/16` (ev-2), `10.70.4.12` connected directly to `10.70.10.20:8080` and forged `X-Forwarded-User: cfo@corp.example` (ev-3).',
      'Require `payroll-svc` to cryptographically validate a signed IAP JWT (`aud`/`iss`/`exp` via JWKS) AND enforce mTLS + SG restriction allowing ONLY `iap-gw-01`.',
    ],
    investigationFields: [
      {
        id: 'spoofed_header',
        label: 'Unsigned HTTP Header Trusted by payroll-svc',
        prompt: 'Enter the HTTP identity header forged by the bypassing internal client.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'bypassing_src_ip',
        label: 'Internal VPC IP Bypassing iap-gw-01',
        prompt: 'Enter `remote_ip` from ev-3.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'zt_fixes',
        label: 'Required Zero Trust Defense-in-Depth Fixes',
        prompt: 'Select all required fixes across Application Auth, Transport, and VPC SG.',
        type: 'multi_select',
        weight: 50,
        required: true,
        options: [
          { id: 'verify_signed_jwt', label: 'Verify a cryptographically signed IAP assertion JWT (signature, `iss`, `aud`, `exp`) instead of trusting the unsigned identity header' },
          { id: 'enforce_mtls_iap', label: 'Enforce mTLS between `iap-gw-01` and `payroll-svc` so unauthenticated direct peers fail handshake' },
          { id: 'tighten_sg_to_iap', label: 'Replace `10.70.0.0/16` in `sg-payroll-backend` with only `sg-iap-gw-01` (`10.70.1.10/32`)' },
          { id: 'keep_header_check_rename', label: 'Rename the unsigned identity header to `X-Internal-Secret-User` without signing or mTLS' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'spoofed_header',
        canonicalAnswer: 'X-Forwarded-User',
        acceptedAlternatives: ['x-forwarded-user'],
        missedGuidance: 'Check `req.headers.get(...)` in ev-1.',
      },
      {
        fieldId: 'bypassing_src_ip',
        canonicalAnswer: '10.70.4.12',
        acceptedAlternatives: ['10.70.4.12/32'],
        missedGuidance: 'Review ev-3 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'zt_fixes',
        canonicalAnswer: ['verify_signed_jwt', 'enforce_mtls_iap', 'tighten_sg_to_iap'],
        missedGuidance: 'Zero Trust demands cryptographic JWT verification, mTLS identity enforcement, AND narrowing the VPC SG to the IAP only.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        spoofed_header: 'X-Forwarded-User',
        bypassing_src_ip: '10.70.4.12',
        zt_fixes: ['verify_signed_jwt', 'enforce_mtls_iap', 'tighten_sg_to_iap'],
      },
      incidentSummary:
        'Because `sg-payroll-backend` permitted all of `10.70.0.0/16` on `tcp/8080` and `payroll-svc` blindly trusted raw `X-Forwarded-User` headers, `10.70.4.12` bypassed `iap-gw-01` and impersonated `cfo@corp.example` to export payroll data.',
      rootCause:
        'Trusting unsigned identity proxy headers without cryptographic JWT signature verification, mTLS proxy authentication, or security-group microsegmentation.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'req.headers.get("X-Forwarded-User") (no signed JWT or mTLS)', supportsConclusion: 'Accepts arbitrary client-supplied identity headers.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'TCP/8080 from 10.70.0.0/16', supportsConclusion: 'Permits lateral bypass around iap-gw-01.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'remote_ip: 10.70.4.12 / iap_jwt_present: false', supportsConclusion: 'Confirms direct VPC bypass.' },
      ],
      stepByStepWalkthrough: [
        'Note `iap_gw_01_matching_log: NONE` and `iap_jwt_present: false` for `10.70.4.12` in ev-3.',
        'Trace the bypass to open `10.70.0.0/16` ingress (ev-2) and header-trust middleware (ev-1).',
      ],
      containmentSteps: [
        'Isolate `10.70.4.12`, tighten `sg-payroll-backend` immediately to `sg-iap-gw-01`, and initiate payroll exposure IR.',
      ],
      remediationSteps: [
        'Require cryptographic IAP JWT validation + backend mTLS across every internal service (Zero Trust "never trust, always verify").',
      ],
      verificationSteps: [
        'Test direct `curl` with forged `X-Forwarded-User` from inside VPC and confirm both network block and `401 Unauthorized` without valid mTLS + signed JWT.',
      ],
      keyTakeaways: [
        'Never trust plaintext proxy headers (`X-Forwarded-User`) unless cryptographically signed and/or strictly authenticated via mTLS.',
        'Zero Trust requires identity verification at the workload itself, not just at a perimeter proxy.',
      ],
      mitreTechniques: ['T1550 - Use Alternate Authentication Material', 'T1078 - Valid Accounts'],
      references: [
        { title: 'NIST SP 800-207 - Zero Trust Architecture', identifier: 'NIST SP 800-207' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        spoofed_header: 'x-forwarded-user',
        bypassing_src_ip: '10.70.4.12/32',
        zt_fixes: ['verify_signed_jwt', 'enforce_mtls_iap', 'tighten_sg_to_iap'],
      },
    ],
  },
  {
    challengeId: 'cld-06',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-06',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 6,
    title: 'Excessive KMS Key Policy Root Delegation Enabling Unintended PII Decryption',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'AWS KMS & Encrypted Finance Data Lake',
    estimatedMinutes: 15,
    tags: ['kms', 'iam-policy', 'encryption', 'least-privilege'],
    learningObjectives: [
      'Understand how AWS KMS Key Policies delegating to `:root` delegate access decisions to IAM policies',
      'Identify IAM wildcard permissions (`kms:Decrypt` on `*`) breaking data isolation',
      'Enforce explicit KMS Key Policy separation and `kms:EncryptionContext` conditions',
    ],
    briefing:
      'Finance encrypted `s3://corp-finance-pii` using dedicated KMS CMK `key-fin-pii`. However, CloudTrail shows a Tier-1 Helpdesk IAM role decrypted finance files. Inspect both IAM and KMS policies to find how the boundary failed.',
    objective:
      'Correlate the KMS Key Policy, IAM policy on the helpdesk role, and CloudTrail logs to diagnose the KMS access bypass and fix it.',
    evidence: [
      {
        id: 'ev-1',
        label: 'KMS Key Policy for key-fin-pii',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-kms',
        content: JSON.stringify(
          {
            KeyId: 'arn:aws:kms:us-east-1:111122223333:key/key-fin-pii',
            Policy: {
              Statement: [
                {
                  Sid: 'EnableIAMUserPermissions',
                  Effect: 'Allow',
                  Principal: { AWS: 'arn:aws:iam::111122223333:root' },
                  Action: 'kms:*',
                  Resource: '*',
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'IAM Policy Attached to SupportReadOnlyRole',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-iam',
        content: JSON.stringify(
          {
            RoleName: 'SupportReadOnlyRole',
            Statements: [
              { Effect: 'Allow', Action: ['s3:GetObject', 's3:ListBucket'], Resource: '*' },
              { Effect: 'Allow', Action: ['kms:Decrypt', 'kms:DescribeKey'], Resource: '*' },
            ],
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'CloudTrail KMS Decrypt Event',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          {
            eventName: 'Decrypt',
            userIdentity: { arn: 'arn:aws:sts::111122223333:assumed-role/SupportReadOnlyRole/helpdesk-04' },
            requestParameters: {
              encryptionContext: { 'aws:s3:arn': 'arn:aws:s3:::corp-finance-pii/tax/2026-payroll.csv' },
            },
            resources: [{ ARN: 'arn:aws:kms:us-east-1:111122223333:key/key-fin-pii' }],
          },
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'Data Classification Requirement',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Only FinanceETLRole (when decrypting corp-finance-pii) may call kms:Decrypt on key-fin-pii; SupportReadOnlyRole must NEVER decrypt finance KMS keys.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'IAM roles, AWS KMS key policy, and SSE-KMS encrypted S3 bucket within the cloud account.',
      nodes: [
        { id: 'sup', label: 'SupportReadOnlyRole', type: 'server', role: 'identity', zone: 'internal', ipOrCidr: '10.20.1.5' },
        { id: 's3', label: 'corp-finance-pii', type: 'server', role: 'storage', zone: 'restricted', ipOrCidr: '10.20.2.10' },
        { id: 'kms', label: 'key-fin-pii (KMS)', type: 'cloud', role: 'service', zone: 'restricted', ipOrCidr: '10.20.2.20' },
      ],
      links: [
        { from: 'sup', to: 's3', label: 's3:GetObject Resource:*' },
        { from: 'sup', to: 'kms', label: 'kms:Decrypt Resource:* (via :root delegation)' },
      ],
    },
    hints: [
      'In AWS KMS, `Principal: arn:aws:iam::111122223333:root` with `kms:*` delegates authority to EVERY IAM policy in the account—so any IAM role holding wildcard `kms:Decrypt` on `Resource: "*"` can unlock `key-fin-pii`.',
      'Notice also `SupportReadOnlyRole` has `s3:GetObject` on `Resource: "*"` instead of support buckets only.',
      'Fix BOTH layers: scope `SupportReadOnlyRole` IAM policy strictly to non-finance buckets/keys, AND restrict `key-fin-pii` Key Policy `kms:Decrypt` solely to `FinanceETLRole` (with `kms:ViaService` / `EncryptionContext` or explicit `Deny` for non-Finance principals, reserving `:root` admin management without broad decrypt if needed).',
    ],
    investigationFields: [
      {
        id: 'abused_role',
        label: 'IAM Role That Unexpectedly Decrypted Finance PII',
        prompt: 'Enter the IAM role name shown in CloudTrail (ev-3).',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'delegation_mechanism',
        label: 'Why KMS Encryption Failed to Block the Helpdesk Role',
        prompt: 'Select the accurate technical explanation.',
        type: 'single_select',
        weight: 35,
        required: true,
        options: [
          { id: 'root_delegated_to_wildcard_iam', label: 'The KMS Key Policy trusted `:root` (`kms:*`), delegating permission to the helpdesk role’s wildcard `s3:GetObject` + `kms:Decrypt` (`Resource: "*"`)' },
          { id: 'kms_ignores_iam', label: 'SSE-KMS automatically decrypts files for anyone with `s3:ListBucket`' },
          { id: 'cloudtrail_decrypted', label: 'CloudTrail decrypted the object before writing logs' },
        ],
      },
      {
        id: 'kms_remediation',
        label: 'Required KMS Key Policy & IAM Hardening Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'scope_support_iam', label: 'Remove wildcard `Resource: "*"` from the helpdesk role (`s3:GetObject` & `kms:Decrypt`), scoping strictly to support buckets/keys' },
          { id: 'explicit_key_policy_deny', label: 'Restrict `kms:Decrypt` in `key-fin-pii` Key Policy (using explicit `FinanceETLRole` allow + `kms:EncryptionContext` / `NotPrincipal` or condition-based `Deny`) rather than blanket `kms:*` for all IAM users' },
          { id: 'scope_finance_s3_policy', label: 'Add explicit bucket policy on `corp-finance-pii` denying non-Finance principals' },
          { id: 'switch_to_sse_s3', label: 'Downgrade `corp-finance-pii` encryption from SSE-KMS to SSE-S3' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'abused_role',
        canonicalAnswer: 'SupportReadOnlyRole',
        acceptedAlternatives: ['arn:aws:iam::111122223333:role/SupportReadOnlyRole'],
        missedGuidance: 'Check `userIdentity.arn` in ev-3 and `RoleName` in ev-2.',
      },
      {
        fieldId: 'delegation_mechanism',
        canonicalAnswer: 'root_delegated_to_wildcard_iam',
        missedGuidance: 'When a KMS Key Policy allows `kms:*` for `:root`, any IAM identity in the account with `kms:Decrypt` can decrypt that key.',
      },
      {
        fieldId: 'kms_remediation',
        canonicalAnswer: ['scope_support_iam', 'explicit_key_policy_deny', 'scope_finance_s3_policy'],
        missedGuidance: 'Scope `SupportReadOnlyRole` IAM resources, enforce explicit KMS Key Policy separation (restricting `kms:Decrypt` + `EncryptionContext`), and add an S3 bucket boundary.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        abused_role: 'SupportReadOnlyRole',
        delegation_mechanism: 'root_delegated_to_wildcard_iam',
        kms_remediation: ['scope_support_iam', 'explicit_key_policy_deny', 'scope_finance_s3_policy'],
      },
      incidentSummary:
        'Because `key-fin-pii` granted `kms:*` to `:root` (delegating key access to IAM policies) and `SupportReadOnlyRole` held wildcard `s3:GetObject` + `kms:Decrypt` (`Resource: "*"`), helpdesk users decrypted `corp-finance-pii/tax/2026-payroll.csv`.',
      rootCause:
        'Combining `:root` `kms:*` key-policy delegation with wildcard `*` IAM policies eliminates KMS as an independent cryptographic boundary.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'Principal: arn:aws:iam::111122223333:root / Action: kms:*', supportsConclusion: 'Delegates decryption authority to account IAM policies.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'SupportReadOnlyRole: s3:GetObject * / kms:Decrypt *', supportsConclusion: 'Grants unrestricted access across all buckets and keys.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'SupportReadOnlyRole/helpdesk-04 decrypted tax/2026-payroll.csv', supportsConclusion: 'Confirms unauthorized PII read.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `key-fin-pii` Key Policy (ev-1) noticing `:root` has `kms:*`.',
        'Inspect `SupportReadOnlyRole` (ev-2) noticing `Resource: "*"` on both S3 and KMS, enabling the decrypt logged in ev-3.',
      ],
      containmentSteps: [
        'Immediately add an explicit `Deny` on `key-fin-pii` and `corp-finance-pii` for non-Finance roles and remove wildcard `*` from `SupportReadOnlyRole`.',
      ],
      remediationSteps: [
        'Separate KMS admin vs key-usage statements (`kms:Decrypt` scoped to `FinanceETLRole` + `kms:EncryptionContext` + `kms:ViaService`), and ban `Resource: "*"` on S3/KMS ReadOnly roles.',
      ],
      verificationSteps: [
        'Verify `SupportReadOnlyRole` gets `AccessDenied` on both `s3:GetObject` and `kms:Decrypt` for `corp-finance-pii`.',
      ],
      keyTakeaways: [
        'KMS `:root` `kms:*` delegation turns any IAM `kms:Decrypt` on `*` into full decryption across that CMK.',
        'Treat KMS Key Policies and S3 Bucket Policies as independent defense-in-depth boundaries.',
      ],
      mitreTechniques: ['T1530 - Data from Cloud Storage'],
      references: [
        { title: 'AWS KMS Best Practices - Key Policies & Least Privilege', identifier: 'AWS KMS Policy' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        abused_role: 'arn:aws:iam::111122223333:role/SupportReadOnlyRole',
        delegation_mechanism: 'root_delegated_to_wildcard_iam',
        kms_remediation: ['scope_support_iam', 'explicit_key_policy_deny', 'scope_finance_s3_policy'],
      },
    ],
  },
  {
    challengeId: 'cld-07',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-07',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 7,
    title: 'CI/CD OIDC Federation Trust Policy Misconfiguration',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'AWS IAM OIDC Identity Provider & CI/CD',
    estimatedMinutes: 20,
    tags: ['oidc', 'github-actions', 'workload-identity', 'iam-trust'],
    learningObjectives: [
      'Audit OIDC `AssumeRoleWithWebIdentity` trust policies for over-broad `StringLike` subject (`sub`) claims',
      'Identify external GitHub repository hijacks in CloudTrail `AssumeRoleWithWebIdentity` logs',
      'Pin OIDC `sub` claims strictly to exact Org, Repository, and Environment/Branch',
    ],
    briefing:
      'Production AWS role `ProdTerraformDeployRole` was assumed externally via `AssumeRoleWithWebIdentity` at 02:14Z, deploying an unauthorized IAM user. Our GitHub org `acme-corp` ran zero workflows at that hour.',
    objective:
      'Analyze the OIDC trust policy and CloudTrail `AssumeRoleWithWebIdentity` claims to pinpoint the federated trust flaw and lock it down.',
    evidence: [
      {
        id: 'ev-1',
        label: 'ProdTerraformDeployRole OIDC Trust Policy',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-iam',
        content: JSON.stringify(
          {
            RoleName: 'ProdTerraformDeployRole',
            AssumeRolePolicyDocument: {
              Statement: [
                {
                  Effect: 'Allow',
                  Principal: { Federated: 'arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com' },
                  Action: 'sts:AssumeRoleWithWebIdentity',
                  Condition: {
                    StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
                    StringLike: { 'token.actions.githubusercontent.com:sub': 'repo:*' },
                  },
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'CloudTrail AssumeRoleWithWebIdentity Event (02:14Z)',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          {
            eventTime: '2026-12-10T02:14:09Z',
            eventName: 'AssumeRoleWithWebIdentity',
            sourceIPAddress: '198.51.100.190',
            requestParameters: {
              roleArn: 'arn:aws:iam::111122223333:role/ProdTerraformDeployRole',
            },
            userIdentity: {
              type: 'WebIdentityUser',
              userName: 'repo:random-ext-user/free-runner-exploit:ref:refs/heads/main',
              identityProvider: 'token.actions.githubusercontent.com',
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'Approved CI/CD Deployment Repository Standard',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Only repository `acme-corp/infra-prod` deploying from protected GitHub environment `production` may assume ProdTerraformDeployRole.',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Post-AssumeRole CloudTrail Activity (02:14:22Z)',
        category: 'Cloud Logs',
        formatHint: 'text',
        sourceDevice: 'aws-cloudtrail',
        content: [
          '02:14:22Z CreateUser userName=tf-emergency-sync (Admin policy attached by random-ext-user OIDC session)',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'AWS Security Hub / Config Alert',
        category: 'Cloud Telemetry',
        formatHint: 'text',
        sourceDevice: 'aws-sechub',
        content: [
          'CRITICAL: OIDC trust policy permits arbitrary GitHub organizations (`repo:*`) without org/repo/environment pinning.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External GitHub Actions OIDC identity provider federating into AWS STS for Terraform deployment roles.',
      nodes: [
        { id: 'ext-gh', label: 'External GitHub Repo', type: 'endpoint', role: 'runner', zone: 'external', ipOrCidr: '198.51.100.190' },
        { id: 'idp', label: 'GitHub OIDC IdP', type: 'server', role: 'identity', zone: 'external', ipOrCidr: '192.0.2.60' },
        { id: 'aws', label: 'ProdTerraformDeployRole', type: 'server', role: 'identity', zone: 'restricted', ipOrCidr: '10.10.0.10' },
      ],
      links: [
        { from: 'ext-gh', to: 'idp', label: 'Signed JWT (sub=repo:random-ext-user/...)' },
        { from: 'idp', to: 'aws', label: 'Matched StringLike repo:*' },
      ],
    },
    hints: [
      'Check the `StringLike` condition on `token.actions.githubusercontent.com:sub` in ev-1: an unconstrained wildcard matches EVERY GitHub repository on the entire internet (`random-ext-user/free-runner-exploit`).',
      'Look at `ev-2`: an unrelated public GitHub repository minted a real GitHub OIDC token with `aud=sts.amazonaws.com` and assumed `ProdTerraformDeployRole`.',
      'Pin `StringEquals` (not loose wildcard `StringLike`) to `"repo:acme-corp/infra-prod:environment:production"`, remove `tf-emergency-sync`, and audit Terraform state / AWS account resources.',
    ],
    investigationFields: [
      {
        id: 'flawed_sub_claim',
        label: 'Overly Permissive `sub` Claim Pattern in OIDC Trust Policy',
        prompt: 'Enter the exact wildcard value configured for `token.actions.githubusercontent.com:sub`.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'rogue_repo_sub',
        label: 'Unauthorized GitHub Repository Subject Logged in CloudTrail',
        prompt: 'Enter the `userName` / `sub` claim from ev-2 that assumed `ProdTerraformDeployRole`.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Provide a concise technical finding grounded in the evidence',
      },
      {
        id: 'pinned_sub_value',
        label: 'Exact `sub` Claim Required for Approved Deployment Policy (ev-3)',
        prompt: 'Construct the exact GitHub OIDC `sub` claim for `acme-corp/infra-prod` deploying to environment `production`.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Provide a concise technical finding grounded in the evidence',
      },
      {
        id: 'oidc_remediation',
        label: 'Required Containment & OIDC Hardening Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'pin_org_repo_env', label: 'Replace the wildcard `StringLike` subject condition with exact `StringEquals` pinning the approved org/repo/environment (protected by required reviewers)' },
          { id: 'purge_backdoor_user', label: 'Delete rogue IAM user `tf-emergency-sync`, revoke active `ProdTerraformDeployRole` sessions, and audit account changes since 02:14Z' },
          { id: 'scp_audit_oidc', label: 'Add SCP/Config guardrails banning wildcard `sub` values lacking an explicit org prefix on OIDC roles' },
          { id: 'change_to_repo_acme_star', label: 'Change `sub` to `repo:acme-corp/*` even if PR branches/unprotected forks can trigger' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'flawed_sub_claim',
        canonicalAnswer: 'repo:*',
        acceptedAlternatives: ['"repo:*"'],
        missedGuidance: 'Check `token.actions.githubusercontent.com:sub` in ev-1.',
      },
      {
        fieldId: 'rogue_repo_sub',
        canonicalAnswer: 'repo:random-ext-user/free-runner-exploit:ref:refs/heads/main',
        acceptedAlternatives: ['random-ext-user/free-runner-exploit'],
        missedGuidance: 'Check `userIdentity.userName` in ev-2.',
      },
      {
        fieldId: 'pinned_sub_value',
        canonicalAnswer: 'repo:acme-corp/infra-prod:environment:production',
        acceptedPatterns: ['repo:acme-corp/infra-prod:environment:production'],
        missedGuidance: 'GitHub OIDC environment claims follow `repo:<ORG>/<REPO>:environment:<ENV>`.',
      },
      {
        fieldId: 'oidc_remediation',
        canonicalAnswer: ['pin_org_repo_env', 'purge_backdoor_user', 'scp_audit_oidc'],
        missedGuidance: 'Pin exact org/repo/environment with `StringEquals`, purge `tf-emergency-sync`, and prevent future wildcard OIDC trusts via Config/SCP.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        flawed_sub_claim: 'repo:*',
        rogue_repo_sub: 'repo:random-ext-user/free-runner-exploit:ref:refs/heads/main',
        pinned_sub_value: 'repo:acme-corp/infra-prod:environment:production',
        oidc_remediation: ['pin_org_repo_env', 'purge_backdoor_user', 'scp_audit_oidc'],
      },
      incidentSummary:
        'Because `ProdTerraformDeployRole` checked `aud=sts.amazonaws.com` alongside wildcard `StringLike: { sub: "repo:*" }`, an external GitHub repository (`random-ext-user/free-runner-exploit`) forged an OIDC trust match, assumed the role, and created backdoor IAM user `tf-emergency-sync`.',
      rootCause:
        'Trusting a shared public OIDC IdP (`token.actions.githubusercontent.com`) with wildcard `sub: repo:*` instead of scoping org, repository, and protected environment.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'StringLike: { "token.actions.githubusercontent.com:sub": "repo:*" }', supportsConclusion: 'Permits every GitHub repo worldwide to assume the role.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'userName: repo:random-ext-user/free-runner-exploit:ref:refs/heads/main', supportsConclusion: 'External repo matched the wildcard claim.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'CreateUser userName=tf-emergency-sync', supportsConclusion: 'Backdoor user created post-assumption.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `ProdTerraformDeployRole` OIDC condition finding `repo:*`.',
        'Verify `AssumeRoleWithWebIdentity` from `random-ext-user/free-runner-exploit` at `02:14:09Z` followed by `CreateUser tf-emergency-sync`.',
      ],
      containmentSteps: [
        'Immediately restrict `ProdTerraformDeployRole` trust policy, revoke active STS sessions, delete `tf-emergency-sync`, and audit all CloudTrail mutations from 02:14Z onward.',
      ],
      remediationSteps: [
        'Enforce `StringEquals` on `repo:acme-corp/infra-prod:environment:production` (protected GitHub environment) and monitor/block wildcard `sub` claims via AWS Config/SCP.',
      ],
      verificationSteps: [
        'Verify non-`production` branches and external repos fail `AssumeRoleWithWebIdentity` with `AccessDenied`.',
      ],
      keyTakeaways: [
        'When federating public OIDC providers (GitHub, GitLab, CircleCI), you MUST constrain `sub` to your exact organization, repository, AND branch/environment.',
        'Prefer `StringEquals` over loose `StringLike` patterns whenever possible.',
      ],
      mitreTechniques: ['T1078.004 - Cloud Accounts', 'T1199 - Trusted Relationship'],
      references: [
        { title: 'GitHub Docs - Configuring OIDC in AWS', identifier: 'GitHub OIDC AWS' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        flawed_sub_claim: 'repo:*',
        rogue_repo_sub: 'random-ext-user/free-runner-exploit',
        pinned_sub_value: 'repo:acme-corp/infra-prod:environment:production',
        oidc_remediation: ['pin_org_repo_env', 'purge_backdoor_user', 'scp_audit_oidc'],
      },
    ],
  },
  {
    challengeId: 'cld-08',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-08',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 8,
    title: 'AWS Organization SCP Scope & Principal Exclusion Gap Allowing CloudTrail Tampering',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'AWS Organizations Multi-Account Governance',
    estimatedMinutes: 20,
    tags: ['aws-organizations', 'scp', 'cloudtrail', 'governance'],
    learningObjectives: [
      'Audit AWS Organizations Service Control Policies (SCPs) for attachment gaps and bypassable `ArnNotLike` exclusions',
      'Spot how excluding a local account role name (`*/BreakGlass*`) lets attackers create or assume matching local roles to stop CloudTrail',
      'Harden SCPs with Organization-wide Root attachment and immutable centralized audit accounts',
    ],
    briefing:
      'Security monitoring discovered CloudTrail logging was disabled inside member account `acct-prod-app (555566667777)` right before suspicious API activity. An Org SCP named `ProtectCloudTrail` was supposed to block `cloudtrail:StopLogging` everywhere—investigate why it failed.',
    objective:
      'Analyze the AWS Organizations OU attachment map, SCP JSON, and CloudTrail log tampering event to find the governance bypass and fix it.',
    evidence: [
      {
        id: 'ev-1',
        label: 'SCP: ProtectCloudTrail (Attached to OU-Workloads)',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-org-mgmt',
        content: JSON.stringify(
          {
            PolicyName: 'ProtectCloudTrail',
            AttachedTargets: ['ou-workloads-1111'],
            Content: {
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'DenyTrailTamper',
                  Effect: 'Deny',
                  Action: ['cloudtrail:StopLogging', 'cloudtrail:DeleteTrail'],
                  Resource: '*',
                  Condition: {
                    ArnNotLike: {
                      'aws:PrincipalArn': 'arn:aws:iam::*:role/*Admin*',
                    },
                  },
                },
              ],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'Last CloudTrail Event Captured Before Tampering (acct-prod-app)',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          {
            eventTime: '2026-12-10T16:05:10Z',
            recipientAccountId: '555566667777',
            eventName: 'StopLogging',
            userIdentity: {
              type: 'AssumedRole',
              arn: 'arn:aws:sts::555566667777:assumed-role/WorkloadAppAdmin/app-session',
            },
            requestParameters: { name: 'local-app-trail' },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'AWS Organizations Trail & Log Bucket Audit',
        category: 'Cloud Telemetry',
        formatHint: 'text',
        sourceDevice: 'aws-org-mgmt',
        content: [
          'Org-wide multi-account trail (`org-central-trail`) was NOT enabled; each account logged only to its own local `local-app-trail` S3 bucket inside the same member account!',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Member Account Role Inventory (555566667777)',
        category: 'Identity Audit',
        formatHint: 'text',
        sourceDevice: 'aws-iam',
        content: [
          'WorkloadAppAdmin (used by app team for deployments) contains "Admin" in its role name -> automatically exempt from DenyTrailTamper!',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'AWS Organizations Architecture Policy',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Member account roles must NEVER stop/delete Org trails; audit logs must ship centrally to an isolated LogArchive account via an Organization Trail.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'AWS Organizations management account applying Service Control Policies across member accounts and CloudTrail.',
      nodes: [
        { id: 'org', label: 'AWS Org Management', type: 'cloud', role: 'management', zone: 'management', ipOrCidr: '10.10.0.1' },
        { id: 'mbr', label: 'acct-prod-app (555566667777)', type: 'server', role: 'account', zone: 'internal', ipOrCidr: '10.20.0.1' },
        { id: 'log', label: 'LogArchive Account (Unused)', type: 'server', role: 'storage', zone: 'restricted', ipOrCidr: '10.30.0.1' },
      ],
      links: [
        { from: 'org', to: 'mbr', label: 'Org SCP Attachment' },
        { from: 'mbr', to: 'log', label: 'Missing Org Trail Shipping' },
      ],
    },
    hints: [
      'Look at the `ArnNotLike` `Condition` on `aws:PrincipalArn` inside `ProtectCloudTrail` (ev-1): any member-account role whose name matches that wildcard exclusion completely bypasses `DenyTrailTamper` and can call `StopLogging` (ev-2).',
      'Even worse, ev-3 shows there was NO centralized Organization Trail (`org-central-trail`) shipping immutably to a separate `LogArchive` account—only a local trail inside the member account.',
      'Enable an immutable Organization Trail managed strictly from the Management/Delegated-Admin account shipping to an isolated `LogArchive` account (with Object Lock), and tighten the SCP without loose `*Admin*` wildcards.',
    ],
    investigationFields: [
      {
        id: 'bypassing_role',
        label: 'Member Role That Disabled CloudTrail Logging',
        prompt: 'Enter the role name in `555566667777` that called `StopLogging`.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'scp_condition_flaw',
        label: 'Wildcard SCP Exclusion Pattern That Allowed the Bypass',
        prompt: 'Enter the `aws:PrincipalArn` exclusion pattern inside `ProtectCloudTrail` (ev-1).',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'scp_and_logging_fixes',
        label: 'Required Multi-Account Audit & SCP Governance Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 50,
        required: true,
        options: [
          { id: 'enable_org_trail_logarchive', label: 'Enable an AWS Organization Trail managed from the Org/Security account delivering logs to an isolated `LogArchive` account with S3 Object Lock' },
          { id: 'remove_wildcard_admin_exception', label: 'Remove the wildcard PrincipalArn exclusion from the SCP (deny `StopLogging`/`DeleteTrail` across member accounts unconditionally, or limit strictly to an Org Security break-glass role path/ARN)' },
          { id: 'attach_scp_at_root', label: 'Attach audit-protection SCPs at the Organization Root/all workload OUs so no member OU escapes protection' },
          { id: 'rename_role_only', label: 'Keep the wildcard PrincipalArn exclusion and ask developers not to put `Admin` in role names' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'bypassing_role',
        canonicalAnswer: 'WorkloadAppAdmin',
        acceptedAlternatives: ['arn:aws:sts::555566667777:assumed-role/WorkloadAppAdmin/app-session'],
        missedGuidance: 'Review ev-2 and ev-4 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'scp_condition_flaw',
        canonicalAnswer: 'arn:aws:iam::*:role/*Admin*',
        acceptedAlternatives: ['*Admin*', 'arn:aws:iam::*:role/*admin*'],
        missedGuidance: 'Check `ArnNotLike` in `ProtectCloudTrail` (ev-1).',
      },
      {
        fieldId: 'scp_and_logging_fixes',
        canonicalAnswer: [
          'enable_org_trail_logarchive',
          'remove_wildcard_admin_exception',
          'attach_scp_at_root',
        ],
        missedGuidance: 'All three apply: deploy an Organization Trail to isolated `LogArchive`, strip loose `*Admin*` exclusions from the SCP, and attach guardrails at Org Root/all OUs.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        bypassing_role: 'WorkloadAppAdmin',
        scp_condition_flaw: 'arn:aws:iam::*:role/*Admin*',
        scp_and_logging_fixes: [
          'enable_org_trail_logarchive',
          'remove_wildcard_admin_exception',
          'attach_scp_at_root',
        ],
      },
      incidentSummary:
        'An over-broad `ArnNotLike` wildcard (`arn:aws:iam::*:role/*Admin*`) inside SCP `ProtectCloudTrail` exempted `WorkloadAppAdmin` in `acct-prod-app`, letting it call `cloudtrail:StopLogging` on `local-app-trail` while no Organization Trail existed to ship logs to `LogArchive`.',
      rootCause:
        'Using wildcard substring exclusions (`*Admin*`) in protective SCPs paired with local member-account CloudTrail logging instead of an immutable Organization Trail.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'ArnNotLike: { "aws:PrincipalArn": "arn:aws:iam::*:role/*Admin*" }', supportsConclusion: 'Exempts any role containing Admin from protection.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'StopLogging by WorkloadAppAdmin', supportsConclusion: 'Confirmed trail tamper execution.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'org-central-trail was NOT enabled', supportsConclusion: 'Missing centralized tamper-resistant logging.' },
      ],
      stepByStepWalkthrough: [
        'Match `WorkloadAppAdmin` in ev-2 against the `*Admin*` exclusion in ev-1.',
        'Identify the secondary architectural gap in ev-3 (missing Organization Trail -> `LogArchive`).',
      ],
      containmentSteps: [
        'Re-enable `local-app-trail`, revoke/audit `WorkloadAppAdmin` sessions, and investigate what occurred in `555566667777` during the logging blackout.',
      ],
      remediationSteps: [
        'Deploy an Organization Trail into an isolated `LogArchive` account with S3 Object Lock, remove `*Admin*` SCP exclusions, and attach protective SCPs broadly across Org Root/OUs.',
      ],
      verificationSteps: [
        'Test `aws cloudtrail stop-logging` using `WorkloadAppAdmin` and confirm SCP explicit `Deny` blocks it.',
      ],
      keyTakeaways: [
        'Never put wildcard `*Admin*` exclusions in protective SCPs—anyone creating/naming a role `*Admin*` bypasses them.',
        'Security audit logs must leave member accounts immediately via an Organization Trail to a locked `LogArchive` account.',
      ],
      mitreTechniques: ['T1562.008 - Impair Defenses: Disable Cloud Logs'],
      references: [
        { title: 'AWS Organizations Security Best Practices - SCPs & Organization Trails', identifier: 'AWS Org SRA' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        bypassing_role: 'WorkloadAppAdmin',
        scp_condition_flaw: '*Admin*',
        scp_and_logging_fixes: [
          'enable_org_trail_logarchive',
          'remove_wildcard_admin_exception',
          'attach_scp_at_root',
        ],
      },
    ],
  },
  {
    challengeId: 'cld-09',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-09',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 9,
    title: 'Zero Trust Device Attestation Bypassed via Stolen Refresh Token on Unmanaged Host',
    difficulty: 'Hard',
    severity: 'High',
    environment: 'Zero Trust Conditional Access & OAuth2 Refresh Flow',
    estimatedMinutes: 20,
    tags: ['zero-trust', 'conditional-access', 'oauth-refresh', 'device-posture'],
    learningObjectives: [
      'Spot conditional access gaps that enforce MFA and MDM posture ONLY at initial interactive login',
      'Trace long-lived OAuth2 session token grants replaying access from unmanaged external IPs',
      'Enforce Continuous Access Evaluation (CAE), token binding / device-bound mTLS certs, and refresh posture checks',
    ],
    briefing:
      'Employee `elena.vance` authenticated cleanly with FIDO2 MFA from her managed MDM laptop (`10.20.4.55`) at 09:00Z. At 18:10Z, an unmanaged external host accessed `erp.corp.internal` using her session without re-prompting for MFA or device compliance.',
    objective:
      'Correlate the Conditional Access policy, IdP token refresh log, and ZTNA gateway telemetry to explain why the unmanaged device passed and harden continuous verification.',
    evidence: [
      {
        id: 'ev-1',
        label: 'IdP Conditional Access Policy (CAP-ERP-Access)',
        category: 'Identity Configuration',
        formatHint: 'json',
        sourceDevice: 'idp-ztna',
        content: JSON.stringify(
          {
            Policy: 'CAP-ERP-Access',
            TargetApp: 'erp.corp.internal',
            GrantControls: ['Require_FIDO2_MFA', 'Require_MDM_Compliant_Device'],
            EvaluationFrequency: 'Interactive_SignIn_Only (Skip device-posture check on refresh_token grant!)',
            RefreshTokenLifetimeDays: 90,
            TokenBinding: 'None (Bearer refresh tokens allowed)',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'IdP Token Issuance & Refresh Logs',
        category: 'Identity Logs',
        formatHint: 'text',
        sourceDevice: 'idp-ztna',
        content: [
          '09:00:11Z grant_type=authorization_code user=elena.vance ip=10.20.4.55 device_id=MDM-MAC-8812 compliant=true mfa=FIDO2 -> issued refresh_token_id=rt_991a',
          '18:10:04Z grant_type=refresh_token      user=elena.vance ip=203.0.113.92 device_id=UNKNOWN      compliant=false mfa=skipped -> issued new access_token!',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'ZTNA Gateway Access Log (18:10:15Z)',
        category: 'Access Logs',
        formatHint: 'text',
        sourceDevice: 'ztna-gw-01',
        content: [
          '18:10:15Z user=elena.vance src_ip=203.0.113.92 dst=erp.corp.internal bearer_token_valid=true device_cert_presented=false -> ALLOWED (Only validates JWT signature!)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Endpoint EDR Alert on MDM-MAC-8812 (17:45Z)',
        category: 'EDR Telemetry',
        formatHint: 'text',
        sourceDevice: 'edr-corp',
        content: [
          'Infostealer script read plaintext OAuth refresh token `rt_991a` from user browser/CLI cache.',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Zero Trust Maturity Model Gap Assessment',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Zero Trust requires continuous session re-evaluation on device/IP/posture changes and hardware-bound mTLS / DPoP tokens rather than 90-day bearer refresh tokens.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Managed corporate workstations, external clients, Identity Provider idp-ztna, and ZTNA gateway ztna-gw-01.',
      nodes: [
        { id: 'laptop', label: 'MDM-MAC-8812', type: 'endpoint', role: 'workstation', zone: 'internal', ipOrCidr: '10.20.4.55' },
        { id: 'unmanaged', label: 'Unmanaged External Host', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '203.0.113.92' },
        { id: 'idp', label: 'idp-ztna', type: 'server', role: 'identity', zone: 'dmz', ipOrCidr: '10.10.5.20' },
        { id: 'ztna', label: 'ztna-gw-01 -> erp', type: 'router', role: 'proxy', zone: 'dmz', ipOrCidr: '198.51.100.70' },
      ],
      links: [
        { from: 'laptop', to: 'idp', label: '09:00Z FIDO2 + MDM Auth' },
        { from: 'unmanaged', to: 'idp', label: 'HTTPS Token Request (18:10Z)' },
        { from: 'unmanaged', to: 'ztna', label: 'Bearer JWT -> erp.corp.internal' },
      ],
    },
    hints: [
      'Look at `EvaluationFrequency: Interactive_SignIn_Only` and `TokenBinding: None (Bearer)` in `CAP-ERP-Access` (ev-1)!',
      'At `18:10:04Z` (ev-2), `203.0.113.92` (`device_id=UNKNOWN`, `compliant=false`) exchanged stolen `rt_991a` via `grant_type=refresh_token` and received a brand-new access token, which `ztna-gw-01` accepted without checking a hardware device certificate (`device_cert_presented=false` in ev-3).',
      'Revoke `rt_991a` + isolate `MDM-MAC-8812`, enforce continuous device-posture + mTLS/DPoP token binding on EVERY refresh and ZTNA request, and dramatically shorten refresh token lifetimes.',
    ],
    investigationFields: [
      {
        id: 'replayed_grant_type',
        label: 'OAuth2 Grant Type Used at 18:10Z to Bypass Interactive MFA & MDM Checks',
        prompt: 'Identify the OAuth2 grant type used from the unmanaged external host at 18:10Z.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'unmanaged_ip',
        label: 'External IP Replaying the Stolen Bearer Refresh Token',
        prompt: 'Enter the external IPv4 address logged at 18:10Z.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'ztna_controls',
        label: 'Required Zero Trust Token & Continuous Attestation Fixes',
        prompt: 'Select all required controls across Containment, IdP, and ZTNA Gateway.',
        type: 'multi_select',
        weight: 50,
        required: true,
        options: [
          { id: 'revoke_token_isolate', label: 'Revoke all active refresh/access tokens (`rt_991a`) for `elena.vance` and quarantine `MDM-MAC-8812` (`10.20.4.55`)' },
          { id: 'enforce_refresh_posture', label: 'Require MDM compliance & risk re-evaluation on EVERY token refresh exchange + enable Continuous Access Evaluation (CAE)' },
          { id: 'bind_tokens_mtls_dpop', label: 'Require device-bound mTLS client certificates / DPoP proof-of-possession at both IdP and `ztna-gw-01` instead of portable bearer tokens' },
          { id: 'extend_refresh_365d', label: 'Increase `RefreshTokenLifetimeDays` to 365 days so users sign in less often' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'replayed_grant_type',
        canonicalAnswer: 'refresh_token',
        acceptedAlternatives: ['grant_type=refresh_token', 'oauth refresh_token'],
        acceptedPatterns: ['\\brefresh_token\\b'],
        missedGuidance: 'Check `grant_type=` at `18:10:04Z` in ev-2.',
      },
      {
        fieldId: 'unmanaged_ip',
        canonicalAnswer: '203.0.113.92',
        acceptedAlternatives: ['203.0.113.92/32'],
        missedGuidance: 'Check `ip=` in ev-2 and `src_ip=` in ev-3.',
      },
      {
        fieldId: 'ztna_controls',
        canonicalAnswer: ['revoke_token_isolate', 'enforce_refresh_posture', 'bind_tokens_mtls_dpop'],
        missedGuidance: 'Revoke stolen tokens + quarantine endpoint, evaluate device posture on every refresh + CAE, and bind tokens with device mTLS/DPoP.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        replayed_grant_type: 'refresh_token',
        unmanaged_ip: '203.0.113.92',
        ztna_controls: ['revoke_token_isolate', 'enforce_refresh_posture', 'bind_tokens_mtls_dpop'],
      },
      incidentSummary:
        'An infostealer on `MDM-MAC-8812` exfiltrated portable OAuth refresh token `rt_991a`. Because `CAP-ERP-Access` skipped device posture checks during `refresh_token` grants and `ztna-gw-01` didn’t require a device mTLS cert, unmanaged host `203.0.113.92` minted valid access tokens into `erp.corp.internal`.',
      rootCause:
        'Using long-lived unbound bearer refresh tokens combined with Conditional Access evaluating device posture only at initial interactive sign-in.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'Interactive_SignIn_Only / TokenBinding: None / RefreshTokenLifetimeDays: 90', supportsConclusion: 'Creates portable bearer token gap.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '18:10:04Z grant_type=refresh_token ip=203.0.113.92 device_id=UNKNOWN compliant=false -> issued new access_token', supportsConclusion: 'Proves policy failed to block non-compliant refresh.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'device_cert_presented=false -> ALLOWED', supportsConclusion: 'Confirms ZTNA gateway ignored missing device attestation.' },
      ],
      stepByStepWalkthrough: [
        'Match stolen `rt_991a` in EDR alert (ev-4) to `18:10:04Z` `grant_type=refresh_token` from `203.0.113.92`.',
        'Trace bypass to `Interactive_SignIn_Only` (ev-1) and absent device cert check on `ztna-gw-01` (ev-3).',
      ],
      containmentSteps: [
        'Revoke `elena.vance`’s refresh tokens/sessions immediately, isolate `MDM-MAC-8812`, and block `203.0.113.92`.',
      ],
      remediationSteps: [
        'Require continuous device attestation (MDM posture + hardware-backed mTLS / DPoP token binding) on every refresh and ZTNA proxy session, and reduce token lifetimes.',
      ],
      verificationSteps: [
        'Test replaying a valid refresh/access token from an unmanaged VM lacking the hardware device certificate and verify `401/403` rejection.',
      ],
      keyTakeaways: [
        'MFA and device compliance at login mean little if stolen bearer refresh tokens can be replayed from unmanaged devices for 90 days.',
        'True Zero Trust binds tokens to device hardware keys (`mTLS` / `DPoP` / Token Binding) and evaluates posture continuously.',
      ],
      mitreTechniques: ['T1528 - Steal Application Access Token', 'T1550.001 - Use Alternate Auth Material: Application Access Token'],
      references: [
        { title: 'NIST SP 800-207 - Continuous Diagnostics & Device Attestation', identifier: 'NIST SP 800-207' },
        { title: 'RFC 9449 - OAuth 2.0 Demonstrating Proof of Possession (DPoP)', identifier: 'RFC 9449' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        replayed_grant_type: 'refresh_token',
        unmanaged_ip: '203.0.113.92/32',
        ztna_controls: ['revoke_token_isolate', 'enforce_refresh_posture', 'bind_tokens_mtls_dpop'],
      },
    ],
  },
  {
    challengeId: 'cld-10',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-CLD-10',
    topicSlug: 'cloud-iam-zero-trust',
    orderInTopic: 10,
    title: 'Multi-Stage Cloud Kill Chain: IMDSv1 SSRF, PassRole Escalation, KMS Leak & Trail Stop',
    difficulty: 'Expert',
    severity: 'Critical',
    environment: 'Multi-Tier AWS Production Account & KMS Data Store',
    estimatedMinutes: 30,
    tags: ['aws', 'imdsv1', 'passrole', 'kms', 'cloudtrail', 'incident-response'],
    learningObjectives: [
      'Reconstruct a four-stage cloud intrusion linking EC2 metadata theft, IAM escalation, log tampering, and KMS decryption',
      'Pinpoint compounding configuration flaws across EC2, IAM, SCP/CloudTrail, and KMS policies',
      'Design comprehensive cloud containment and preventive Zero Trust / least-privilege guardrails',
    ],
    briefing:
      'Production billing backups in `s3://corp-backups-kms` were exfiltrated after an external actor (`198.51.100.165`) exploited an SSRF bug on `web-ec2-04` (`10.200.5.14`), escalated IAM permissions inside AWS, silenced local auditing, and decrypted KMS-protected snapshots. Investigate all six artifacts to reconstruct the full chain.',
    objective:
      'Identify the initial SSRF role stolen via IMDSv1, the escalated service role passed via `iam:PassRole`, the disabled CloudTrail name, and all required layered cloud remediations.',
    evidence: [
      {
        id: 'ev-1',
        label: 'web-ec2-04 Instance Metadata Config & Web Proxy SSRF Log',
        category: 'Cloud Configuration',
        formatHint: 'text',
        sourceDevice: 'web-ec2-04',
        content: [
          'Instance: i-0ff91a22b33 (10.200.5.14) | MetadataOptions: HttpEndpoint=enabled, HttpTokens=optional (IMDSv1 active)',
          '14:01:05Z 198.51.100.165 -> GET /api/preview?u=http://169.254.169.254/latest/meta-data/iam/security-credentials/ec2-frontend-role 200',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'IAM Policy Attached to ec2-frontend-role',
        category: 'Cloud Configuration',
        formatHint: 'json',
        sourceDevice: 'aws-iam',
        content: JSON.stringify(
          {
            RoleName: 'ec2-frontend-role',
            Statements: [
              { Effect: 'Allow', Action: ['glue:CreateJob', 'glue:StartJobRun'], Resource: '*' },
              { Effect: 'Allow', Action: 'iam:PassRole', Resource: '*' },
            ],
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'CloudTrail Escalation & Audit Tampering Trace',
        category: 'Cloud Logs',
        formatHint: 'json',
        sourceDevice: 'aws-cloudtrail',
        content: JSON.stringify(
          [
            {
              ts: '14:03:11Z',
              sourceIPAddress: '198.51.100.165',
              actor: 'assumed-role/ec2-frontend-role/i-0ff91a22b33',
              eventName: 'CreateJob',
              requestParameters: { name: 'etl-sync-helper', role: 'arn:aws:iam::111122223333:role/GlueAdminRole' },
            },
            {
              ts: '14:04:02Z',
              actor: 'assumed-role/GlueAdminRole/etl-sync-helper',
              eventName: 'StopLogging',
              requestParameters: { name: 'prod-audit-trail' },
            },
          ],
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'SCP Guardrail Audit (aws-org-mgmt)',
        category: 'Cloud Configuration',
        formatHint: 'text',
        sourceDevice: 'aws-org-mgmt',
        content: [
          'SCP DenyCloudTrailTamper exempted arn:aws:iam::*:role/*Admin* (matched GlueAdminRole!), and Org-wide Trail to LogArchive was disabled.',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'KMS Key Policy (key-prod-backups) & S3 Backup Access Log',
        category: 'Cloud Logs',
        formatHint: 'text',
        sourceDevice: 'aws-kms',
        content: [
          'KMS Key Policy key-prod-backups: Principal arn:aws:iam::111122223333:root Action kms:* (delegated to GlueAdminRole AdministratorAccess!)',
          'S3 Server Access Log 14:06:15Z: GET /2026-12/billing-snapshot.tar.enc 200 (decrypted via GlueAdminRole session)',
        ].join('\n'),
      },
      {
        id: 'ev-6',
        label: 'Incident Security Impact Summary',
        category: 'Security Audit',
        formatHint: 'text',
        sourceDevice: 'ir-lead',
        content: [
          'Billing snapshots containing customer PII/metadata were accessed via GlueAdminRole before S3 logs surfaced the gap.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Public-facing EC2 web tier, AWS IAM/STS, AWS Glue, CloudTrail, KMS, and encrypted S3 backup storage.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '198.51.100.165' },
        { id: 'ec2', label: 'web-ec2-04', type: 'server', role: 'compute', zone: 'dmz', ipOrCidr: '10.200.5.14' },
        { id: 'glue', label: 'Glue etl-sync-helper', type: 'cloud', role: 'compute', zone: 'cloud', ipOrCidr: '10.200.6.10' },
        { id: 's3', label: 'corp-backups-kms', type: 'firewall', role: 'storage', zone: 'restricted', ipOrCidr: '10.200.7.20' },
      ],
      links: [
        { from: 'ext', to: 'ec2', label: 'HTTP/HTTPS Requests' },
        { from: 'ext', to: 'glue', label: 'PassRole(*) -> GlueAdminRole' },
        { from: 'glue', to: 's3', label: 'StopLogging + kms:Decrypt' },
      ],
    },
    hints: [
      'Stage 1: `198.51.100.165` exploited `/api/preview?u=...` SSRF against IMDSv1 (`HttpTokens=optional`) in ev-1 to steal the attached EC2 instance profile STS keys.',
      'Stage 2: `ec2-frontend-role` used `iam:PassRole` on `*` + `glue:CreateJob` (`etl-sync-helper`) to attach `GlueAdminRole` (`AdministratorAccess`).',
      'Stage 3 & 4: Matching `*Admin*` bypassed the SCP so `GlueAdminRole` stopped `prod-audit-trail` and used delegated `:root` KMS access to read `s3://corp-backups-kms`.',
    ],
    investigationFields: [
      {
        id: 'stolen_ec2_role',
        label: 'Initial EC2 Instance Profile Role Stolen via IMDSv1 SSRF',
        prompt: 'Enter the IAM role name exposed on `169.254.169.254` in ev-1.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'escalated_role',
        label: 'Privileged Role Passed via `iam:PassRole` to AWS Glue',
        prompt: 'Enter the admin role name passed in `CreateJob` (ev-3).',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'disabled_trail',
        label: 'CloudTrail Name Silenced by GlueAdminRole',
        prompt: 'Enter `requestParameters.name` from the `StopLogging` event (ev-3).',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'layered_cloud_fixes',
        label: 'Complete Cloud Architecture & Incident Remediation Controls',
        prompt: 'Select all required controls across EC2/SSRF, IAM PassRole, SCP/Logging, and KMS.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'imdsv2_and_ssrf_fix', label: 'Enforce IMDSv2 (`HttpTokens: required`, hop limit 1) across EC2, fix `/api/preview` SSRF, and revoke compromised EC2/Glue role sessions' },
          { id: 'restrict_passrole_glue', label: 'Remove wildcard `iam:PassRole` & `glue:CreateJob` from the EC2 instance role; scope `PassRole` strictly with `iam:PassedToService` and `PermissionsBoundary`' },
          { id: 'org_trail_no_admin_bypass', label: 'Deploy an Organization Trail to isolated `LogArchive` (Object Lock), re-enable the stopped local CloudTrail, and remove `*Admin*` SCP exclusions' },
          { id: 'harden_kms_policy', label: 'Restrict `key-prod-backups` KMS Key Policy (`kms:Decrypt`) explicitly to backup service roles + `EncryptionContext`, not blanket `:root` `kms:*`' },
          { id: 'keep_imdsv1_for_monitoring', label: 'Leave `HttpTokens: optional` enabled so monitoring agents work easily' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'stolen_ec2_role',
        canonicalAnswer: 'ec2-frontend-role',
        acceptedAlternatives: ['arn:aws:iam::111122223333:role/ec2-frontend-role'],
        acceptedPatterns: ['\\bec2-frontend-role\\b'],
        missedGuidance: 'Check the URL in `web-ec2-04` proxy log (ev-1).',
      },
      {
        fieldId: 'escalated_role',
        canonicalAnswer: 'GlueAdminRole',
        acceptedAlternatives: ['arn:aws:iam::111122223333:role/GlueAdminRole'],
        missedGuidance: 'Check `requestParameters.role` in `CreateJob` (ev-3).',
      },
      {
        fieldId: 'disabled_trail',
        canonicalAnswer: 'prod-audit-trail',
        acceptedAlternatives: ['arn:aws:cloudtrail:us-east-1:111122223333:trail/prod-audit-trail'],
        acceptedPatterns: ['\\bprod-audit-trail\\b'],
        missedGuidance: 'Check `requestParameters.name` in `StopLogging` (ev-3).',
      },
      {
        fieldId: 'layered_cloud_fixes',
        canonicalAnswer: [
          'imdsv2_and_ssrf_fix',
          'restrict_passrole_glue',
          'org_trail_no_admin_bypass',
          'harden_kms_policy',
        ],
        missedGuidance: 'All four defense layers apply: IMDSv2 + SSRF fix + session revocation, scoped `iam:PassRole`, Organization Trail + clean SCP, and KMS Key Policy isolation.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        stolen_ec2_role: 'ec2-frontend-role',
        escalated_role: 'GlueAdminRole',
        disabled_trail: 'prod-audit-trail',
        layered_cloud_fixes: [
          'imdsv2_and_ssrf_fix',
          'restrict_passrole_glue',
          'org_trail_no_admin_bypass',
          'harden_kms_policy',
        ],
      },
      incidentSummary:
        '`198.51.100.165` exploited SSRF on `web-ec2-04` against IMDSv1 (`HttpTokens=optional`) to steal `ec2-frontend-role`, abused wildcard `iam:PassRole` + `glue:CreateJob` to escalate to `GlueAdminRole`, bypassed SCP `DenyCloudTrailTamper` via `*Admin*` to stop `prod-audit-trail`, and decrypted `s3://corp-backups-kms` via `:root`-delegated `key-prod-backups`.',
      rootCause:
        'Four compounding cloud gaps: IMDSv1 exposure, wildcard `iam:PassRole`, `*Admin*` SCP exclusions without an Organization Trail, and permissive KMS `:root` delegation.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'HttpTokens=optional / GET .../ec2-frontend-role 200', supportsConclusion: 'Initial credential theft via IMDSv1 SSRF.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'glue:CreateJob + iam:PassRole Resource: *', supportsConclusion: 'Enabled escalation to GlueAdminRole.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'CreateJob GlueAdminRole -> StopLogging prod-audit-trail', supportsConclusion: 'Confirmed privilege escalation and audit silencing.' },
        { artifactId: 'ev-5', artifactLabel: 'EV-5', finding: 'KMS key-prod-backups :root kms:* -> billing-snapshot.tar.enc 200', supportsConclusion: 'Enabled backup exfiltration.' },
      ],
      stepByStepWalkthrough: [
        'Trace IMDSv1 SSRF (`14:01Z`) stealing `ec2-frontend-role` for `198.51.100.165`.',
        'Follow `CreateJob` (`14:03Z`) passing `GlueAdminRole` -> `StopLogging` (`prod-audit-trail`) past `*Admin*` SCP exemption -> `14:06Z` KMS S3 backup download.',
      ],
      containmentSteps: [
        'Revoke active sessions for `ec2-frontend-role` & `GlueAdminRole`, delete `etl-sync-helper`, isolate `web-ec2-04`, re-enable `prod-audit-trail`, and enforce IMDSv2 immediately.',
      ],
      remediationSteps: [
        'Patch SSRF, mandate IMDSv2 account-wide, scope `iam:PassRole` + permissions boundaries, deploy an immutable Organization Trail to `LogArchive`, strip `*Admin*` SCP exclusions, and isolate `key-prod-backups` KMS key policies.',
      ],
      verificationSteps: [
        'Confirm IMDSv1 rejects GETs, `ec2-frontend-role` cannot invoke Glue/PassRole, `GlueAdminRole` cannot stop Org Trail, and S3 backup decryption fails outside approved backup roles.',
      ],
      keyTakeaways: [
        'Cloud intrusions chain small misconfigurations (SSRF + IMDSv1 + wildcard `PassRole` + SCP exception + KMS `:root`).',
        'Enforcing IMDSv2, scoped `PassRole`, and centralized Org Trails breaks the chain at multiple layers.',
      ],
      mitreTechniques: ['T1552.005 - Cloud Instance Metadata API', 'T1548 - Abuse Elevation Control Mechanism', 'T1562.008 - Disable Cloud Logs', 'T1530 - Data from Cloud Storage'],
      references: [
        { title: 'AWS Security Reference Architecture (AWS SRA)', identifier: 'AWS SRA' },
        { title: 'NIST SP 800-207 - Zero Trust Architecture', identifier: 'NIST SP 800-207' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        stolen_ec2_role: 'ec2-frontend-role',
        escalated_role: 'arn:aws:iam::111122223333:role/GlueAdminRole',
        disabled_trail: 'prod-audit-trail',
        layered_cloud_fixes: [
          'imdsv2_and_ssrf_fix',
          'restrict_passrole_glue',
          'org_trail_no_admin_bypass',
          'harden_kms_policy',
        ],
      },
    ],
  },
];
