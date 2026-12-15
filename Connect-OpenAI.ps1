# Windows desktop setup only. Never accept a key as an argument or echo provider errors.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, System.Security, System.Net.Http
[Windows.Forms.Application]::EnableVisualStyles()

$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Normie'
$destination = Join-Path $directory 'openai.dpapi'
$model = if ($env:OPENAI_MODEL) { $env:OPENAI_MODEL.Trim() } else { 'gpt-6-luna' }

function Save-NormieKey([string]$Value) {
    $plain = [Text.Encoding]::UTF8.GetBytes($Value)
    try {
        $encrypted = [Security.Cryptography.ProtectedData]::Protect(
            $plain, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    } finally {
        [Array]::Clear($plain, 0, $plain.Length)
    }
    [void][IO.Directory]::CreateDirectory($directory)
    $temp = Join-Path $directory ([IO.Path]::GetRandomFileName())
    try {
        [IO.File]::WriteAllBytes($temp, $encrypted)
        if ([IO.File]::Exists($destination)) {
            [IO.File]::Replace($temp, $destination, [Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temp, $destination)
        }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function Test-NormieKey([string]$Value) {
    $handler = New-Object Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(15)
    try {
        $client.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Value)
        $endpoint = 'https://api.openai.com/v1/models/' + [Uri]::EscapeDataString($model)
        $response = $client.GetAsync($endpoint).GetAwaiter().GetResult()
        try {
            if ($response.IsSuccessStatusCode) {
                $data = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
                if ($data.object -ne 'model' -or !$data.id) { return 0 }
            }
            return [int]$response.StatusCode
        } finally { $response.Dispose() }
    } catch { return 0 }
    finally { $client.Dispose() }
}

$form = New-Object Windows.Forms.Form
$form.Text = 'Normie | Connect OpenAI'
$form.ClientSize = [Drawing.Size]::new(480, 286)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$form.Font = [Drawing.Font]::new('Segoe UI', 10)
$form.BackColor = [Drawing.Color]::White
$form.ForeColor = [Drawing.Color]::FromArgb(20,43,59)
$form.AutoScaleMode = 'Dpi'

function Add-NormieControl($control, $x, $y, $width, $height, $label) {
    $control.SetBounds($x, $y, $width, $height)
    $control.Text = $label
    $form.Controls.Add($control)
    return $control
}
$title = Add-NormieControl (New-Object Windows.Forms.Label) 22 17 432 35 'Connect OpenAI to Normie'
$title.Font = [Drawing.Font]::new('Segoe UI', 15, [Drawing.FontStyle]::Bold)
$info = Add-NormieControl (New-Object Windows.Forms.Label) 24 61 434 48 'Paste your OpenAI API key here. Windows will encrypt it for this account, outside the project folder.'
$field = Add-NormieControl (New-Object Windows.Forms.TextBox) 24 117 430 30 ''
$field.AccessibleName = 'OpenAI API key'
$field.UseSystemPasswordChar = $true
$field.MaxLength = 1024
$status = Add-NormieControl (New-Object Windows.Forms.Label) 24 155 434 64 "We will check access to $model with OpenAI. This check sends no portfolio data and generates no text."
$cancel = Add-NormieControl (New-Object Windows.Forms.Button) 198 228 98 36 'Cancel'
$cancel.DialogResult = 'Cancel'
$save = Add-NormieControl (New-Object Windows.Forms.Button) 304 228 150 36 'Verify and save'
$save.BackColor = $form.ForeColor
$save.ForeColor = [Drawing.Color]::White
$save.FlatStyle = 'Flat'
$form.AcceptButton = $save
$form.CancelButton = $cancel
$form.Add_Shown({ $form.Activate(); [void]$field.Focus() })
$save.Add_Click({
    $value = $field.Text.Trim()
    $status.ForeColor = [Drawing.Color]::DarkRed
    if ($value -notmatch '^sk-[A-Za-z0-9._-]{16,}$') {
        $status.Text = 'Enter a complete OpenAI API key starting with sk-.'
        return
    }
    $save.Enabled = $false
    $field.Enabled = $false
    try {
        $status.Text = 'Checking with OpenAI...'
        $form.Refresh()
        $code = Test-NormieKey $value
        if ($code -ne 200) {
            $status.Text = switch ($code) {
                401 { 'OpenAI rejected the key. Check that it is active and try again.' }
                403 { 'No model access. Check that this key allows Models read and Responses write.' }
                404 { "This project cannot access $model. Check model access." }
                429 { 'OpenAI is limiting requests. Please retry shortly.' }
                default { 'Could not verify access with OpenAI. Check your connection and retry.' }
            }
            return
        }
        Save-NormieKey $value
        $field.Clear()
        $form.DialogResult = 'OK'
        $form.Close()
    } catch {
        $status.Text = 'Windows could not save the key. Your previous settings are unchanged.'
    } finally {
        $value = $null
        if (!$form.IsDisposed) {
            $save.Enabled = $true
            $field.Enabled = $true
        }
    }
})
try { $result = $form.ShowDialog() }
finally { $field.Clear(); $form.Dispose() }
if ($result -ne 'OK') { exit 1 }
