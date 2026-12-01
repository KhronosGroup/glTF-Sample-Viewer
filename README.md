# glTF Sample Viewer Web App

[![](../assets/images/BoomBox.jpg)](https://github.khronos.org/glTF-Sample-Viewer-Release/)

This is the official [Khronos glTF](https://www.khronos.org/gltf/) Sample Viewer, supporting glTF 2.0 and 2.1, using [WebGL 2.0](https://www.khronos.org/webgl/):

# Viewer

Link to the live [glTF Sample Viewer](https://github.khronos.org/glTF-Sample-Viewer-Release/).

Pushes to `main` deploy to the live viewer. Pushes to other branches deploy to
`https://github.khronos.org/glTF-Sample-Viewer-Release/preview/<branch>/`,
preserving slashes in branch names (for example, `feature/foo` deploys to
`preview/feature/foo/`). Main deployments preserve the branch previews.
Dependabot updates still run the build and size checks but do not deploy previews.
Deleting a branch removes its preview directory without affecting the live viewer
or other branch previews. Preview cleanup runs from the workflow on the default branch.

## Features

### glTF

- [x] glTF 2.1 (and 2.0)
- [KHR_accessor_float64](https://github.com/KhronosGroup/glTF/pull/2397)
    - [x] Animations
    - [x] KHR_animation_pointer
    - [ ] Mesh Attributes not supported since WebGL2 only supports 32 bit
    - [ ] Skins not supported since WebGL2 only supports 32 bit
- [x] [KHR_animation_pointer](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_animation_pointer)
- [x] [KHR_draco_mesh_compression](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_draco_mesh_compression)
- [x] [KHR_implicit_shapes](https://github.com/eoineoineoin/glTF_Physics/blob/master/extensions/2.0/Khronos/KHR_implicit_shapes/README.md)
- [x] [KHR_interactivity](https://github.com/KhronosGroup/glTF/pull/2293)
- [x] [KHR_gaussian_splatting](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_gaussian_splatting/README.md)
- [x] [KHR_lights_punctual](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_lights_punctual)
- [x] [KHR_materials_anisotropy](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_anisotropy)
- [x] [KHR_materials_clearcoat](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_clearcoat)
- [x] [KHR_materials_diffuse_transmission](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_diffuse_transmission/README.md)
- [x] [KHR_materials_dispersion](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_dispersion)
- [x] [KHR_materials_emissive_strength](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_emissive_strength)
- [x] [KHR_materials_ior](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_ior)
- [x] [KHR_materials_iridescence](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_iridescence)
- [x] [KHR_materials_pbrSpecularGlossiness](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_pbrSpecularGlossiness)
- [x] [KHR_materials_retroreflection](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_retroreflection)
- [x] [KHR_materials_sheen](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_sheen)
- [x] [KHR_materials_specular](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_specular)
- [x] [KHR_materials_transmission](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_transmission)
- [x] [KHR_materials_unlit](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_unlit)
- [x] [KHR_materials_variants](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_variants)
- [x] [KHR_materials_volume](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_volume)
- [x] [KHR_materials_scatter](https://github.com/KhronosGroup/glTF/pull/2579)
    - [x] Thin-walled mode
    - [x] Volumetric mode
- [x] [KHR_meshopt_compression](https://github.com/KhronosGroup/glTF/pull/2517)
- [x] [KHR_mesh_quantization](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_mesh_quantization)
- [x] [KHR_node_hoverability](https://github.com/KhronosGroup/glTF/pull/2426)
- [x] [KHR_node_selectability](https://github.com/KhronosGroup/glTF/pull/2422)
- [x] [KHR_node_visibility](https://github.com/KhronosGroup/glTF/pull/2410)
- [x] [KHR_physics_rigid_bodies](https://github.com/eoineoineoin/glTF_Physics/blob/master/extensions/2.0/Khronos/KHR_physics_rigid_bodies/README.md)\
    Supported Engines:
  - NVIDIA PhysX ([limitations](https://github.com/KhronosGroup/glTF-Sample-Renderer/blob/main/PhysicsEngines.md))
- [x] [KHR_texture_basisu](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_texture_basisu)
- [x] [KHR_texture_transform](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_texture_transform)
- [x] [KHR_xmp_json_ld](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_xmp_json_ld)
- [x] [EXT_mesh_gpu_instancing](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_mesh_gpu_instancing)
- [x] [EXT_meshopt_compression](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_meshopt_compression)
- [x] [EXT_texture_webp](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_texture_webp)

### UI

- Select all [glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) directly via UI
- Load your own glTF/glb and HDR files via drag and drop
- Customize lighting and tone mapping
- Check validation errors with the integrated [glTF-Validator](https://github.com/KhronosGroup/glTF-Validator)
- Select different material variants
- Enable/disable specific animations
- Enable/disable glTF features/extensions and view debug channels
- Override morph target weights in the Morph Overrides section of Advanced
  Controls (shown for models with morph targets). Its switch reveals a flat list
  of nodes in the selected scene, identified by node names (or mesh names/node
  indices) and target names from `mesh.extras.targetNames`. Each target has a
  0 to 1 slider and a numeric input for any value. Controls start unset; setting
  one overrides only that node's target, including animated weights, while unset
  targets keep their asset/animation values. Clearing the input unsets it, and
  turning the switch off unsets all targets in all scenes. Overrides persist
  across scene changes, but not model loads.
- Download renderings and current camera properties
- Show statistics about the currently loaded file
- Specify URL parameters to modify behavior on load
- The Physics tab will only be visible if a loaded glTF contains the `KHR_physics_rigid_bodies` extension. It provides functionality to enable/disable/reset the physics simulation, select a physics engine, manually step through the simulation and enable/disable debug visualization.

## Usage

### Controls

The Camera tab offers three camera modes:

- **Orbit**: turntable rotation around the focus point, keeping the horizon level.
- **Arcball**: free rotation around the focus point. Dragging near the edge of the view rolls it. Roll is levelled out when switching to Orbit or Fly.
- **Fly**: move freely through the scene, keeping the horizon level.

`left click + drag` : Orbit (Orbit), rotate and roll (Arcball) or look around (Fly)

`right mouse button + drag` : Pan / strafe the camera

`middle mouse button + drag` \
`scroll` : Zoom (Orbit, Arcball) or dolly (Fly)

`double click` : Focus on the picked node, or reset the view when clicking empty space

`shift` (held) : 2.5× faster keyboard navigation

`W A S D` (Orbit, Arcball) : Orbit / rotate · `Q E` (Arcball) : Roll · `arrow keys` : Pan · `+` / `-` : Zoom

`W A S D Q E` (Fly) : Move forward / left / back / right / down / up · `arrow keys` (Fly) : Look · `+` / `-` (Fly) : Dolly

`GUI` : Use to change models and settings

### Change glTF model

- Choose one of the glTF models in the selection list
- Drag and drop glTF files into viewer

### Change the environment map

- Drag and drop a .hdr panorama file

### URL parameters

URL parameters are added at the end of the sample viewer URL: \
`?key=value&another_key=another_value`

Possible parameters:

- `model=URL_to_file`: Load glTF/glb from specified URL
- `noUI`: Disable UI
- `yaw=90`: Orbit the camera around the model along the Y-axis in degrees. With 90 degrees you look at the model from the left side.
- `pitch=90`: Orbit the camera around the model along the X-axis in degrees. With 90 degrees you look at the model from the top. Value range: -90 to 90
- `distance=5`: The models gets smaller with positive and bigger with negative numbers. Relative to the initial camera position.

## Setup

For local usage and debugging, please follow these instructions:

1. Checkout the [`main`](../../tree/main) branch

2. Pull the submodule for the required [glTF-Sample-Renderer](https://github.com/KhronosGroup/glTF-Sample-Renderer) `git submodule update  --init --recursive`

3. Build the web app
    - run `npm install`
    - start a demo in the browser with `npm run dev`, and open http://localhost:5173.

When making changes, the project is automatically rebuilt and the `./dist` directory is populated with the web app. This directory contains all files necessary for deployment to a web server.

## Debugging

- Requirements
    - [Visual Studio Code](https://code.visualstudio.com/) or [vscodium](https://github.com/VSCodium/vscodium)
    - [Chrome](https://www.google.com/chrome/) or [Firefox](https://www.mozilla.org/en-US/firefox/new/)
- Install the [Debugger for Chrome](https://marketplace.visualstudio.com/items?itemName=msjsdiag.debugger-for-chrome) or [Debugger for Firefox](https://marketplace.visualstudio.com/items?itemName=hbenl.vscode-firefox-debug) extension for Visual Studio Code
- Open the project directory in Visual Studio Code and select `Debug->Add Configuration->Chrome` or `Debug->Add Configuration->Firefox` so the `.vscode/launch.json` file is created.
- For chrome: Append `/dist` to `${workspaceFolder}` in the `launch.json` file
- `Debug->Start Debugging` should now launch a Chrome or Firefox window with the sample viewer and VS Code breakpoints should be hit.

## Formatting

Running `npm run format` normalizes formatting and prints linting issues, fixing if possible.
