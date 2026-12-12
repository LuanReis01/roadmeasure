# -*- coding: utf-8 -*-
"""
RoadMeasure — comparação de motores de PK: execução REAL no ArcGIS Pro (motor B-Pro).

Usa SÓ ferramentas do "Basic toolset" da Linear Referencing toolbox, incluídas no
ArcGIS Pro Basic/Standard/Advanced (NÃO requer a extensão ArcGIS Linear Referencing):
    Create Routes, Calibrate Routes, Locate Features Along Routes, Make Route Event Layer.

Entradas (geradas pelos testes do RoadMeasure: `npx vitest run apps/web/test/arcgis-lr.test.ts`):
    entradas/eixos.geojson      eixo real da A25 (RRN, IP CC-BY), um por caso de teste (ROUTE_ID)
    entradas/referencias.csv    referências PK FICTÍCIAS de teste (não são PK oficiais)
    entradas/pontos.csv         pontos a localizar
    entradas/pks.csv            PK a posicionar

Execução (Python do ArcGIS Pro):
    "C:\\Program Files\\ArcGIS\\Pro\\bin\\Python\\scripts\\propy.bat" docs\\arcgis\\lr_compare_pro.py

ESTADO: script NÃO executado pela equipa (ArcGIS Pro não instalado no ambiente de desenvolvimento).
Os nomes de parâmetros seguem a documentação das ferramentas; confirmar na primeira execução.

Saída: docs/arcgis/resultados-pro/*.csv — enviar à equipa RoadMeasure para preencher a coluna
"B-Pro" da tabela comparativa em docs/ARCGIS_ESTUDO.md.
"""
import csv
import os

import arcpy

HERE = os.path.dirname(os.path.abspath(__file__))
IN_DIR = os.path.join(HERE, "entradas")
OUT_DIR = os.path.join(HERE, "resultados-pro")
os.makedirs(OUT_DIR, exist_ok=True)

arcpy.env.overwriteOutput = True
gdb = os.path.join(OUT_DIR, "lr_compare.gdb")
if not arcpy.Exists(gdb):
    arcpy.management.CreateFileGDB(OUT_DIR, "lr_compare.gdb")
arcpy.env.workspace = gdb

WGS84 = arcpy.SpatialReference(4326)
PT_TM06 = arcpy.SpatialReference(3763)  # ETRS89 / Portugal TM06 — metros
SEARCH = "20 Meters"


def points_from_csv(name, out):
    tmp = out + "_wgs84"
    arcpy.management.XYTableToPoint(os.path.join(IN_DIR, name), tmp, "LON", "LAT", coordinate_system=WGS84)
    arcpy.management.Project(tmp, out, PT_TM06)
    return out


def dump(table, fields, csv_name):
    path = os.path.join(OUT_DIR, csv_name)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(fields)
        with arcpy.da.SearchCursor(table, fields) as cur:
            for row in cur:
                w.writerow(row)
    print("  ->", path)


print("1. Eixos: GeoJSON (WGS84) -> PT-TM06")
arcpy.conversion.JSONToFeatures(os.path.join(IN_DIR, "eixos.geojson"), "eixos_wgs84", "POLYLINE")
arcpy.management.Project("eixos_wgs84", "eixos_tm06", PT_TM06)

print("2. Create Routes (measure source LENGTH = comprimento planar PT-TM06)")
arcpy.lr.CreateRoutes("eixos_tm06", "ROUTE_ID", "rotas", "LENGTH")

print("3. Calibrate Routes (DISTANCE, interpolar só entre pontos, sem extrapolação)")
points_from_csv("referencias.csv", "refs")
arcpy.lr.CalibrateRoutes(
    "rotas", "ROUTE_ID", "refs", "ROUTE_ID", "PK_M", "rotas_calibradas",
    "DISTANCE", SEARCH, "BETWEEN", "NO_BEFORE", "NO_AFTER", "IGNORE", "KEEP",
)

print("4. Locate Features Along Routes (PK de pontos)")
points_from_csv("pontos.csv", "pontos")
arcpy.lr.LocateFeaturesAlongRoutes(
    "pontos", "rotas_calibradas", "ROUTE_ID", SEARCH, "pontos_pk",
    "RID POINT MEAS", "ALL", "DISTANCE", "ZERO", "FIELDS",
)
# Os 4 casos partilham a mesma geometria: manter só o resultado na rota do próprio caso
arcpy.management.MakeTableView("pontos_pk", "pontos_pk_v", "RID = ROUTE_ID")
dump("pontos_pk_v", ["ROUTE_ID", "PROBE", "MEAS", "DISTANCE"], "pontos_pk.csv")

print("5. Make Route Event Layer (posição de cada PK)")
arcpy.management.CopyRows(os.path.join(IN_DIR, "pks.csv"), "pks")
arcpy.lr.MakeRouteEventLayer("rotas_calibradas", "ROUTE_ID", "pks", "ROUTE_ID POINT PK_M", "pks_lyr", add_error_field="ERROR_FIELD")
arcpy.management.Project("pks_lyr", "pks_pos_wgs84", WGS84)
arcpy.management.AddFields("pks_pos_wgs84", [["LON", "DOUBLE"], ["LAT", "DOUBLE"]])
arcpy.management.CalculateGeometryAttributes("pks_pos_wgs84", [["LON", "POINT_X"], ["LAT", "POINT_Y"]])
dump("pks_pos_wgs84", ["ROUTE_ID", "PK_M", "LOC_ERROR", "LON", "LAT"], "pks_posicao.csv")

print("6. Medidas das rotas (comprimento e intervalo M)")
arcpy.management.AddFields("rotas_calibradas", [["M_MIN", "DOUBLE"], ["M_MAX", "DOUBLE"], ["LEN_TM06", "DOUBLE"]])
with arcpy.da.UpdateCursor("rotas_calibradas", ["SHAPE@", "M_MIN", "M_MAX", "LEN_TM06"]) as cur:
    for shape, *_ in cur:
        cur.updateRow([shape, shape.extent.MMin, shape.extent.MMax, shape.length])
dump("rotas_calibradas", ["ROUTE_ID", "M_MIN", "M_MAX", "LEN_TM06"], "rotas.csv")

print("Concluído. Resultados em", OUT_DIR)
