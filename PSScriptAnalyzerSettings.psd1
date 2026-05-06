# PSScriptAnalyzer settings — Neiry Hyperscan WebApp (Cursor / VS Code + scripts/ps-lint.ps1).
# Requires: Install-Module PSScriptAnalyzer -Scope CurrentUser
#
# Exclude rules that clash with deliberate operator ergonomics (colored cli output).

@{
    Severity            = @('Error', 'Warning', 'Information')
    IncludeDefaultRules = $true
    ExcludeRules        = @(
        # Operator UX: deliberate colored host output across launchers.
        'PSAvoidUsingWriteHost'
        # Common in provisioning / lab one-off scripts referencing machine env.
        'PSAvoidGlobalVars'
    )
}
