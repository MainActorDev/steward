#!/bin/bash
# Reproduce serve/Dockerfile's build without Docker (no pulls here): the RUN lines of pack and deps on this Mac, into $S/img
set -euo pipefail
S=<scratch>; W=<worktree>
export TMPDIR=$S/tmp PATH=<local> npm_config_cache=$S/npmcache
rm -rf $S/img && mkdir -p $S/img/pack $S/img/deps $S/img/out
# the context the dockerignore allows (git ls-files of the whitelisted paths)
cd $W && for p in package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.build.json demo/ui/package.json console/server/package.json console/web/package.json src grammars bin/steward.ts bin/steward-eval.ts bin/steward-prices.ts README.md LICENSE; do git ls-files -z -- "$p" | xargs -0 -I{} rsync -R {} $S/img/pack/; done
cp -R $S/img/pack/. $S/img/deps/ && rm -rf $S/img/deps/src $S/img/deps/grammars $S/img/deps/bin $S/img/deps/README.md $S/img/deps/LICENSE $S/img/deps/tsconfig*.json
cd $S/img/pack && npx -y pnpm@10.34.10 install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward" > ../pack-install.txt 2>&1
npx -y pnpm@10.34.10 pack --pack-destination $S/img/out > ../pack.txt 2>&1
mkdir $S/img/app && tar -xzf $S/img/out/mainactordev-steward-*.tgz -C $S/img/app --strip-components=1
node -p 'process.platform + "/" + process.arch' > $S/img/out/build-platform
cd $S/img/deps && npx -y pnpm@10.34.10 install --frozen-lockfile --prod --ignore-scripts --filter "@mainactordev/steward" > ../deps-install.txt 2>&1
mv $S/img/deps/node_modules $S/img/app/node_modules
mkdir -p $S/img/data $S/img/app/agents
echo "emulated image: $(ls $S/img/app | tr '\n' ' ')"
