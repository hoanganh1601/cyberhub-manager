<#
.SYNOPSIS
    CyberHub Manager v2 - OSI Layer 1 & Endpoint Hardening Script for Windows Gaming Workstations.

.DESCRIPTION
    Khoa cong luu tru USB (USB Mass Storage) ma VAN GIU NGUYEN thiet bi ngoai vi choi game
    (USB HID: chuot gaming, ban phim co, tai nghe USB, tay cam). Dong thoi tang cuong bao mat
    endpoint cho may tram khach hang tai phong may / Cyber Game:
      - Chan USB Mass Storage (USBSTOR Start=4 + Policy Deny Read/Write/Execute o dia roi)
      - Tat AutoRun/AutoPlay chong phat tan ma doc qua thiet bi gan ngoai
      - Chan truy cap Registry Editor, Command Prompt (CMD) va hop thoai Run cho user khach
      - Tuy chon khoa Task Manager (-LockTaskManager)
      - Cau hinh tu dong khoa man hinh khi nhan roi (-IdleTimeoutSeconds, mac dinh 600s)
      - Tat giao thuc cu SMBv1 & bat Windows Defender Firewall o che do Block Inbound
      - In kem Checklist khoa BIOS/UEFI & vat ly (OSI Tang 1)

.PARAMETER DryRun
    Che do xem truoc (mac dinh neu khong truyen -Apply/-Revert/-Status). Khong sua Registry/He thong.

.PARAMETER Apply
    Ap dung chinh sach hardening len may tram Windows hien tai (yeu cau Run as Administrator).

.PARAMETER Revert
    Khoi phuc cau hinh mac dinh de ky thuat vien bao tri / cai dat game (yeu cau Run as Administrator).

.PARAMETER Status
    Kiem tra trang thai hardening hien tai cua may tram (chi doc, khong sua doi).

.PARAMETER LockTaskManager
    Tuy chon khoa luon Task Manager doi voi tai khoan khach (mac dinh KHONG khoa de khach tu tat game treo).

.PARAMETER IdleTimeoutSeconds
    Thoi gian nhan roi (giay) truoc khi bat man hinh khoa. Mac dinh: 600 (10 phut).

.EXAMPLE
    .\harden_gaming_pc.ps1 -DryRun
    Xem truoc tat ca cac thay doi se duoc ap dung.

.EXAMPLE
    .\harden_gaming_pc.ps1 -Apply -IdleTimeoutSeconds 600
    Ap dung khoa USB luu tru va hardening endpoint (chay bang PowerShell Administrator).

.EXAMPLE
    .\harden_gaming_pc.ps1 -Status
    Kiem tra nhanh xem may tram da dat chuan bao mat chua.

.EXAMPLE
    .\harden_gaming_pc.ps1 -Revert
    Mo lai USB luu tru va cac cong cu he thong de bao tri.
#>

[CmdletBinding(DefaultParameterSetName = 'DryRun')]
param(
    [Parameter(ParameterSetName = 'DryRun')]
    [switch]$DryRun,

    [Parameter(ParameterSetName = 'Apply')]
    [switch]$Apply,

    [Parameter(ParameterSetName = 'Revert')]
    [switch]$Revert,

    [Parameter(ParameterSetName = 'Status')]
    [switch]$Status,

    [switch]$LockTaskManager,

    [ValidateRange(60, 3600)]
    [int]$IdleTimeoutSeconds = 600
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Registry paths
$UsbStorPath = 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR'
$RemovableStorageGuid = '{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}'
$RemovableStoragePolicyPath = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\$RemovableStorageGuid"
$ExplorerPoliciesPath = 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer'
$SystemPoliciesPath = 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
$AutoPlayPolicyPath = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer'
$ScreenSaverPath = 'HKCU:\Control Panel\Desktop'

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Ensure-RegistryKey {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -Path $Path -Force | Out-Null
    }
}

function Get-RegistryValueSafe {
    param(
        [string]$Path,
        [string]$Name
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        return $null
    }
    $props = Get-ItemProperty -LiteralPath $Path -ErrorAction SilentlyContinue
    if ($null -eq $props) {
        return $null
    }
    if ($props.PSObject.Properties.Name -contains $Name) {
        return $props.$Name
    }
    return $null
}

function Write-ChecklistBiosPhysical {
    Write-Host ''
    Write-Host '=========================================================================' -ForegroundColor Cyan
    Write-Host '  CHECKLIST KHOA VAT LY & BIOS/UEFI (OSI TANG 1 - THAO TAC THU CONG)     ' -ForegroundColor Cyan
    Write-Host '=========================================================================' -ForegroundColor Cyan
    Write-Host '  [1] Dat mat khau BIOS/UEFI Supervisor Password (khong dung pass mac dinh)'
    Write-Host '  [2] Tat quyen Boot tu USB / External HDD / CD-ROM / PXE (neu khong dung BootROM)'
    Write-Host '  [3] Bat Secure Boot + TPM 2.0 (chong nap OS/rootkit la tu ben ngoai)'
    Write-Host '  [4] Vo hieu hoa cong USB mat truoc (Front Panel Header) neu khong can thiet,'
    Write-Host '      hoac lap khoa co cong USB (USB Port Blocker) cho cac cong du thua'
    Write-Host '  [5] Khoa co thung may (Chassis Lock) & nep giu cap mang/cap nguon/chuot/phim'
    Write-Host '  [6] Kiem tra may tram da cam dung cong Switch Access VLAN 10 (Port Isolation ON)'
    Write-Host '=========================================================================' -ForegroundColor Cyan
}

function Show-HardeningStatus {
    Write-Host '=== KIEM TRA TRANG THAI HARDENING MAY TRAM CYBERHUB ===' -ForegroundColor Cyan

    $usbStart = Get-RegistryValueSafe -Path $UsbStorPath -Name 'Start'
    $denyRead = Get-RegistryValueSafe -Path $RemovableStoragePolicyPath -Name 'Deny_Read'
    $denyWrite = Get-RegistryValueSafe -Path $RemovableStoragePolicyPath -Name 'Deny_Write'
    $denyExec = Get-RegistryValueSafe -Path $RemovableStoragePolicyPath -Name 'Deny_Execute'
    $noAutoRun = Get-RegistryValueSafe -Path $AutoPlayPolicyPath -Name 'NoDriveTypeAutoRun'
    $disableReg = Get-RegistryValueSafe -Path $SystemPoliciesPath -Name 'DisableRegistryTools'
    $disableCmd = Get-RegistryValueSafe -Path $SystemPoliciesPath -Name 'DisableCMD'
    $noRun = Get-RegistryValueSafe -Path $ExplorerPoliciesPath -Name 'NoRun'
    $idleSec = Get-RegistryValueSafe -Path $ScreenSaverPath -Name 'ScreenSaveTimeOut'

    $checks = @(
        [PSCustomObject]@{ Control = 'USB Mass Storage (USBSTOR=4)'; Current = $usbStart; Compliant = ($usbStart -eq 4) }
        [PSCustomObject]@{ Control = 'Removable Disk Deny_Read';     Current = $denyRead; Compliant = ($denyRead -eq 1) }
        [PSCustomObject]@{ Control = 'Removable Disk Deny_Write';    Current = $denyWrite; Compliant = ($denyWrite -eq 1) }
        [PSCustomObject]@{ Control = 'Removable Disk Deny_Execute';  Current = $denyExec; Compliant = ($denyExec -eq 1) }
        [PSCustomObject]@{ Control = 'Disable AutoRun (0xFF=255)';   Current = $noAutoRun; Compliant = ($noAutoRun -eq 255) }
        [PSCustomObject]@{ Control = 'Disable Registry Tools';       Current = $disableReg; Compliant = ($disableReg -eq 1) }
        [PSCustomObject]@{ Control = 'Disable CMD (Guest Profile)';  Current = $disableCmd; Compliant = ($disableCmd -in @(1, 2)) }
        [PSCustomObject]@{ Control = 'Disable Win+R Run Dialog';     Current = $noRun; Compliant = ($noRun -eq 1) }
        [PSCustomObject]@{ Control = 'Idle Screen Lock Timeout (s)'; Current = $idleSec; Compliant = ($null -ne $idleSec -and [int]$idleSec -le 900) }
    )

    $checks | Format-Table -AutoSize
    Write-ChecklistBiosPhysical
}

function Invoke-HardeningApply {
    param([bool]$WhatIfMode)

    $actions = @(
        "1. Khoa driver USB Mass Storage ($UsbStorPath -> Start = 4) - VAN GIU USB HID (chuot/phim/tai nghe)"
        "2. Bat Policy chan Doc/Ghi/Chay thiet bi luu tru roi ($RemovableStoragePolicyPath -> Deny_Read/Write/Execute = 1)"
        "3. Tat hoan toan AutoRun/AutoPlay ($AutoPlayPolicyPath -> NoDriveTypeAutoRun = 0xFF)"
        "4. Chan Registry Editor (DisableRegistryTools = 1), CMD (DisableCMD = 2) va Win+R (NoRun = 1)"
        "5. Khoa Task Manager: $(if ($LockTaskManager) { 'BAT (DisableTaskMgr = 1)' } else { 'KHONG khoa (mac dinh de khach tat game treo)' })"
        "6. Dat khoa man hinh nhan roi sau $IdleTimeoutSeconds giay (ScreenSaverIsSecure = 1)"
        "7. Tat SMBv1 & bat Windows Defender Firewall (Block Inbound) tren Domain/Private/Public"
    )

    if ($WhatIfMode) {
        Write-Host '=== CHE DO DRY-RUN (KHONG THAY DOI HE THONG) ===' -ForegroundColor Yellow
        foreach ($item in $actions) {
            Write-Host "  [DRY-RUN] $item"
        }
        Write-Host ''
        Write-Host 'De ap dung that, mo PowerShell bang quyen Administrator va chay:' -ForegroundColor Green
        Write-Host "  .\harden_gaming_pc.ps1 -Apply -IdleTimeoutSeconds $IdleTimeoutSeconds"
        Write-ChecklistBiosPhysical
        return
    }

    if (-not (Test-IsAdministrator)) {
        throw 'Lenh -Apply yeu cau chay PowerShell voi quyen Administrator (Run as Administrator).'
    }

    Write-Host '=== DANG AP DUNG HARDENING CHO MAY TRAM CYBERHUB ===' -ForegroundColor Green

    # 1. Disable USB Mass Storage driver while leaving USB HID (mouse/keyboard/headset) untouched
    Ensure-RegistryKey -Path $UsbStorPath
    Set-ItemProperty -LiteralPath $UsbStorPath -Name 'Start' -Type DWord -Value 4

    # 2. Enforce Removable Storage Deny policy (Read/Write/Execute)
    Ensure-RegistryKey -Path $RemovableStoragePolicyPath
    Set-ItemProperty -LiteralPath $RemovableStoragePolicyPath -Name 'Deny_Read' -Type DWord -Value 1
    Set-ItemProperty -LiteralPath $RemovableStoragePolicyPath -Name 'Deny_Write' -Type DWord -Value 1
    Set-ItemProperty -LiteralPath $RemovableStoragePolicyPath -Name 'Deny_Execute' -Type DWord -Value 1

    # 3. Disable AutoRun across all drive types
    Ensure-RegistryKey -Path $AutoPlayPolicyPath
    Set-ItemProperty -LiteralPath $AutoPlayPolicyPath -Name 'NoDriveTypeAutoRun' -Type DWord -Value 255

    # 4. Lock down customer profile tools (Regedit, CMD, Run dialog)
    Ensure-RegistryKey -Path $SystemPoliciesPath
    Set-ItemProperty -LiteralPath $SystemPoliciesPath -Name 'DisableRegistryTools' -Type DWord -Value 1
    Set-ItemProperty -LiteralPath $SystemPoliciesPath -Name 'DisableCMD' -Type DWord -Value 2

    Ensure-RegistryKey -Path $ExplorerPoliciesPath
    Set-ItemProperty -LiteralPath $ExplorerPoliciesPath -Name 'NoRun' -Type DWord -Value 1

    if ($LockTaskManager) {
        Set-ItemProperty -LiteralPath $SystemPoliciesPath -Name 'DisableTaskMgr' -Type DWord -Value 1
    }

    # 5. Idle screen lock
    Ensure-RegistryKey -Path $ScreenSaverPath
    Set-ItemProperty -LiteralPath $ScreenSaverPath -Name 'ScreenSaveActive' -Type String -Value '1'
    Set-ItemProperty -LiteralPath $ScreenSaverPath -Name 'ScreenSaverIsSecure' -Type String -Value '1'
    Set-ItemProperty -LiteralPath $ScreenSaverPath -Name 'ScreenSaveTimeOut' -Type String -Value ([string]$IdleTimeoutSeconds)

    # 6. Disable legacy SMBv1 and ensure Windows Firewall blocks unsolicited inbound connections
    if (Get-Command Set-SmbServerConfiguration -ErrorAction SilentlyContinue) {
        Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force
    }
    if (Get-Command Set-NetFirewallProfile -ErrorAction SilentlyContinue) {
        Set-NetFirewallProfile -Profile Domain, Private, Public -Enabled True -DefaultInboundAction Block
    }

    Write-Host '[OK] Da ap dung thanh cong chinh sach khoa USB luu tru & hardening endpoint.' -ForegroundColor Green
    Write-Host '     Luu y: Khoi dong lai may hoac dang nhap lai tai khoan khach de policy co hieu luc day du.' -ForegroundColor Yellow
    Write-ChecklistBiosPhysical
}

function Invoke-HardeningRevert {
    if (-not (Test-IsAdministrator)) {
        throw 'Lenh -Revert yeu cau chay PowerShell voi quyen Administrator (Run as Administrator).'
    }

    Write-Host '=== DANG KHOI PHUC CAU HINH DE BAO TRI ===' -ForegroundColor Yellow

    # Restore USB Mass Storage to Manual Start (3)
    if (Test-Path -LiteralPath $UsbStorPath) {
        Set-ItemProperty -LiteralPath $UsbStorPath -Name 'Start' -Type DWord -Value 3
    }

    # Remove Removable Storage Deny policies
    if (Test-Path -LiteralPath $RemovableStoragePolicyPath) {
        foreach ($prop in @('Deny_Read', 'Deny_Write', 'Deny_Execute')) {
            Remove-ItemProperty -LiteralPath $RemovableStoragePolicyPath -Name $prop -ErrorAction SilentlyContinue
        }
    }

    # Restore Regedit / CMD / Run / TaskMgr
    if (Test-Path -LiteralPath $SystemPoliciesPath) {
        foreach ($prop in @('DisableRegistryTools', 'DisableCMD', 'DisableTaskMgr')) {
            Remove-ItemProperty -LiteralPath $SystemPoliciesPath -Name $prop -ErrorAction SilentlyContinue
        }
    }
    if (Test-Path -LiteralPath $ExplorerPoliciesPath) {
        Remove-ItemProperty -LiteralPath $ExplorerPoliciesPath -Name 'NoRun' -ErrorAction SilentlyContinue
    }

    Write-Host '[OK] Da mo khoa USB luu tru va cac cong cu he thong. Nho chay lai -Apply sau khi bao tri!' -ForegroundColor Green
}

switch ($PSCmdlet.ParameterSetName) {
    'Status' { Show-HardeningStatus }
    'Apply'  { Invoke-HardeningApply -WhatIfMode $false }
    'Revert' { Invoke-HardeningRevert }
    default  { Invoke-HardeningApply -WhatIfMode $true }
}
