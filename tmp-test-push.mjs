import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
const ps =
  "$branch = ([string](git symbolic-ref --quiet --short HEAD | Select-Object -First 1)).Trim(); " +
  "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; " +
  "if ([string]::IsNullOrWhiteSpace($branch)) { Write-Error 'no branch'; exit 1 }; " +
  "git add -A .; " +
  "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; " +
  "$hasStaged = $false; " +
  "git diff --cached --quiet; " +
  "if ($LASTEXITCODE -eq 1) { $hasStaged = $true } " +
  "elseif ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; " +
  "$hasUnpushed = $false; " +
  "$branchStatus = git status --porcelain --branch; " +
  "if ($branchStatus -match '\[ahead [0-9]+') { $hasUnpushed = $true }; " +
  "if (-not $hasStaged -and -not $hasUnpushed) { Write-Output 'NO_CHANGES_TO_PUSH'; exit 0 }; " +
  "if ($hasStaged) { " +
    "git commit -m 'a'; " +
    "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } " +
  "}; " +
  "git ls-remote --exit-code origin \"refs/heads/$branch\" > $null 2>&1; " +
  "if ($LASTEXITCODE -eq 0) { " +
    "git fetch origin $branch; " +
    "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; " +
    "$behindCount = git rev-list --count \"HEAD..origin/$branch\"; " +
    "if ([int]$behindCount -gt 0) { " +
      "git rebase --autostash \"origin/$branch\"; " +
      "if ($LASTEXITCODE -ne 0) { $pullExit = $LASTEXITCODE; git rebase --abort 2>$null; exit $pullExit } " +
    "}; " +
  "}; " +
  "git push -u origin $branch; " +
  "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";

const t0 = Date.now();
try {
  const { stdout, stderr } = await execFileAsync(
    "C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe",
    ["-NoProfile", "-Command", ps],
    { cwd: "E:/code/code", maxBuffer: 10 * 1024 * 1024, windowsHide: true },
  );
  console.log("SUCCESS in", Date.now() - t0, "ms");
  console.log("stdout:", (stdout || "").slice(-600));
  console.log("stderr:", (stderr || "").slice(-300));
} catch (e) {
  console.log("FAILED in", Date.now() - t0, "ms | code:", e.code, "| killed:", e.killed, "| signal:", e.signal);
  console.log("stderr:", (e.stderr || "").slice(-600));
  console.log("stdout:", (e.stdout || "").slice(-600));
}
