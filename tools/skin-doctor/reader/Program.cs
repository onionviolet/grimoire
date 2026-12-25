using SteamDatabase.ValvePak;
using ValveResourceFormat;
using ValveResourceFormat.ResourceTypes;
using System.Text.Json;

using var pak = new Package();
pak.Read(args[0]);
var entry = pak.FindEntry(args[1]) ?? throw new InvalidDataException("Model missing");
pak.ReadEntry(entry, out var bytes);
using var resource = new Resource { FileName = args[1] };
resource.Read(new MemoryStream(bytes));
var model = (Model)resource.DataBlock!;
var meshes = model.GetEmbeddedMeshes().ToArray();
var vertices = meshes.SelectMany(m => m.Mesh.VBIB.VertexBuffers).Sum(b => (long)b.ElementCount);
Console.WriteLine(JsonSerializer.Serialize(new { meshes = meshes.Length, bones = model.Skeleton.Bones.Length, vertices }));
