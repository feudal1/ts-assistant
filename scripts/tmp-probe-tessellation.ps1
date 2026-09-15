
$ErrorActionPreference = 'Continue'
try {
  $app = [Runtime.InteropServices.Marshal]::GetActiveObject("SLDWORKS.Application")
} catch {
  Write-Output "NO-SW: $_"
  exit 1
}
$doc = $app.ActiveDoc
if (-not $doc) { Write-Output "NO-ACTIVE-DOC"; exit 1 }
Write-Output ("doc: " + $doc.GetTitle())
$cfg = $doc.ConfigurationManager.ActiveConfiguration
$root = $cfg.GetRootComponent3($true)

function Get-FirstPartComponent($parent) {
  foreach ($c in @($parent.GetChildren())) {
    $path = $c.GetPathName()
    if ($path -and $path.ToLower().EndsWith(".sldprt") -and -not $c.IsSuppressed()) { return $c }
    if ($path -and $path.ToLower().EndsWith(".sldasm") -and -not $c.IsSuppressed()) {
      $r = Get-FirstPartComponent $c
      if ($r) { return $r }
    }
  }
  return $null
}
$c0 = Get-FirstPartComponent $root
if (-not $c0) { Write-Output "NO-PART"; exit 1 }
Write-Output ("component: " + $c0.Name2 + "  path: " + $c0.GetPathName())

$bodies = $c0.GetBodies2(2)
Write-Output ("GetBodies2(2) -> " + @($bodies).Count + " bodies; type: " + $bodies.GetType().Name)
$body = @($bodies)[0]
Write-Output ("body: " + $body.Name + " class: " + $body.GetType().Name)

$tess = $body.GetTessellation($null)
Write-Output ("tessellation class: " + $tess.GetType().FullName)

foreach ($prop in @('SurfacePlaneTolerance','SurfacePlaneAngleTolerance','CurveChordTolerance','NeedVertexNormal','ImprovedQuality','MatchType')) {
  try { $v = $tess.$prop; Write-Output ("  prop $prop = $v") } catch { Write-Output ("  prop $prop MISSING: " + $_.Exception.Message.Split("`n")[0]) }
}
try { $tess.SurfacePlaneTolerance = 0.0004; Write-Output "  set SurfacePlaneTolerance OK" } catch { Write-Output ("  set SurfacePlaneTolerance FAIL: " + $_.Exception.Message.Split("`n")[0]) }
try { $tess.SurfacePlaneAngleTolerance = 0.31416; Write-Output "  set SurfacePlaneAngleTolerance OK" } catch { Write-Output ("  set SurfacePlaneAngleTolerance FAIL: " + $_.Exception.Message.Split("`n")[0]) }

$ready = $tess.Tessellate()
Write-Output ("Tessellate() -> " + $ready)
try { $vc = $tess.GetVertexCount(); Write-Output ("GetVertexCount -> " + $vc) } catch { Write-Output ("GetVertexCount FAIL: " + $_.Exception.Message.Split("`n")[0]) }
try { $fc = $tess.GetFacetCount(); Write-Output ("GetFacetCount -> " + $fc) } catch { Write-Output ("GetFacetCount FAIL: " + $_.Exception.Message.Split("`n")[0]) }
try { $p = $tess.GetVertexPoint(0); Write-Output ("GetVertexPoint(0) -> type " + $p.GetType().Name + " val: " + (@($p) | ForEach-Object { $_ }) -join ',') } catch { Write-Output ("GetVertexPoint FAIL: " + $_.Exception.Message.Split("`n")[0]) }


$faces = $body.GetFaces()
Write-Output ("body.GetFaces -> " + @($faces).Count)
if (@($faces).Count -gt 0) {
  $face0 = @($faces)[0]
  try {
    $facets = $tess.GetFaceFacets($face0)
    Write-Output ("GetFaceFacets(face0) -> " + @($facets).Count + " facets")
    $f0 = @($facets)[0]
    if ($f0) {
      Write-Output ("facet class: " + $f0.GetType().FullName)
      try { $fv = $f0.GetFacetVertices(); Write-Output ("GetFacetVertices -> type " + $fv.GetType().Name + " count " + @($fv).Count + " first: " + (@($fv)[0])) } catch { Write-Output ("GetFacetVertices FAIL: " + $_.Exception.Message.Split("`n")[0]) }
    }
  } catch { Write-Output ("GetFaceFacets FAIL: " + $_.Exception.Message.Split("`n")[0]) }
}
