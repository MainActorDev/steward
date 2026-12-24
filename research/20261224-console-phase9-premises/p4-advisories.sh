#!/bin/sh
# p4: advisories per candidate package (GitHub GraphQL securityVulnerabilities); withdrawn ones are marked
for p in protobufjs @bufbuild/protobuf long; do
  echo "== $p"
  gh api graphql -f query="{ securityVulnerabilities(first: 50, ecosystem: NPM, package: \"$p\") { nodes { advisory { ghsaId severity publishedAt withdrawnAt summary } vulnerableVersionRange firstPatchedVersion { identifier } } } }" --jq '.data.securityVulnerabilities.nodes[] | [.advisory.ghsaId, .advisory.severity, .advisory.publishedAt[0:10], (.advisory.withdrawnAt // "-"), .vulnerableVersionRange, (.firstPatchedVersion.identifier // "-"), .advisory.summary] | @tsv'
done
