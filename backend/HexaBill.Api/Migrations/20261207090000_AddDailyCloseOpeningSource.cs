using HexaBill.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HexaBill.Api.Migrations;

/// <summary>
/// P1-04: where a daily close's opening cash came from, and why it differs from the carried-over count.
/// Additive, nullable, raw idempotent SQL (PostgreSQL), same style as the other recent migrations.
/// </summary>
[DbContext(typeof(AppDbContext))]
[Migration("20261207090000_AddDailyCloseOpeningSource")]
public sealed class AddDailyCloseOpeningSource : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;
        migrationBuilder.Sql(@"
ALTER TABLE ""DailyCashCloses"" ADD COLUMN IF NOT EXISTS ""OpeningFromCloseId"" integer NULL;
ALTER TABLE ""DailyCashCloses"" ADD COLUMN IF NOT EXISTS ""OpeningCashReason"" character varying(500) NULL;");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;
        migrationBuilder.Sql(@"
ALTER TABLE ""DailyCashCloses"" DROP COLUMN IF EXISTS ""OpeningFromCloseId"";
ALTER TABLE ""DailyCashCloses"" DROP COLUMN IF EXISTS ""OpeningCashReason"";");
    }
}
