Add-Type -AssemblyName System.Speech

$outDir = Join-Path $PSScriptRoot "..\audio"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = -1
$synth.Volume = 100

$english = $synth.GetInstalledVoices() |
  Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like "en-*" } |
  Select-Object -First 1
if ($english) {
  $synth.SelectVoice($english.VoiceInfo.Name)
}

$clips = @{
  "start.wav" = "Ho ho ho! Let the hunt begin!"
  "clue-1.wav" = "Ho ho ho! You found the first clue. The next card is hiding near something warm and cozy, like a sofa or a favorite blanket."
  "clue-2.wav" = "Wonderful work! Santa's second riddle: look where the family keeps cold treats and midnight snacks."
  "clue-3.wav" = "Almost there, little elf! The third clue is waiting near coats, shoes, or the front door."
  "finale.wav" = "You did it! Follow the sparkle to the Christmas tree. Your treasure is waiting nearby."
  "yay.wav" = "Yay!"
  "redirect.wav" = "Ho ho! Slow down, little elf. Let's find the next clue first!"
  "already.wav" = "You already found that one! Keep hunting for the next clue."
}

foreach ($name in $clips.Keys) {
  $path = Join-Path $outDir $name
  $synth.SetOutputToWaveFile($path)
  $synth.Speak($clips[$name])
}

$synth.SetOutputToDefaultAudioDevice()
$synth.Dispose()
Get-ChildItem $outDir | Select-Object Name, Length
