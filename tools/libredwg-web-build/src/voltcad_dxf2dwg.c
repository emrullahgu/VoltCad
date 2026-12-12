/*
 * VoltCAD — LibreDWG DXF -> DWG converter for WebAssembly (Emscripten MEMFS).
 * Copyright (C) 2026 VoltCAD. License: GPL-3.0-or-later (links LibreDWG, GPL-3.0+).
 *
 * Mirrors programs/dxf2dwg.c of LibreDWG 0.14 for "dxf2dwg --as r2000":
 *   dwg.opts = loglevel; dwg.header.version = R_2000;
 *   dxf_read_file (in, &dwg);
 *   dwg.opts |= loglevel; dwg.header.version = R_2000;
 *   if (dwg.header.from_version == R_INVALID) dwg.header.from_version = R_2000;
 *   dwg_write_file (out, &dwg);
 * The JS side writes the DXF into MEMFS, calls vc_dxf2dwg() and reads the DWG
 * back. A fresh module instance is used per conversion, so the Dwg_Data is
 * not freed here (same as dxf2dwg for a single file).
 */
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <emscripten/emscripten.h>
#include "dwg.h"

static int last_read_error = 0;
static int last_write_error = 0;

/* Target is always R2000 (AC1015); loglevel 0..9 (messages go to stderr) */
EMSCRIPTEN_KEEPALIVE int
vc_dxf2dwg (const char *in, const char *out, int loglevel)
{
  Dwg_Data dwg;
  int error;
  memset (&dwg, 0, sizeof (Dwg_Data));
  last_read_error = last_write_error = 0;
  loglevel &= DWG_OPTS_LOGLEVEL;
  dwg.opts = loglevel;
  dwg.header.version = R_2000;
  error = dxf_read_file (in, &dwg);
  last_read_error = error;
  if (error >= DWG_ERR_CRITICAL)
    return error;
  dwg.opts |= loglevel;
  dwg.header.version = R_2000;
  if (dwg.header.from_version == R_INVALID)
    dwg.header.from_version = dwg.header.version;
  unlink (out);
  error = dwg_write_file (out, &dwg);
  last_write_error = error;
  return error;
}

EMSCRIPTEN_KEEPALIVE int
vc_last_read_error (void)
{
  return last_read_error;
}

EMSCRIPTEN_KEEPALIVE int
vc_last_write_error (void)
{
  return last_write_error;
}

/* LibreDWG release tag, e.g. "0.14" (-DVC_LIBREDWG_VERSION from the build script) */
#ifndef VC_LIBREDWG_VERSION
#  define VC_LIBREDWG_VERSION ""
#endif
EMSCRIPTEN_KEEPALIVE const char *
vc_libredwg_version (void)
{
  return VC_LIBREDWG_VERSION;
}
