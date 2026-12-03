// Pictures that replace the ground, bark and leaf patterns the 3D view otherwise makes from noise.
//   ground   one picture per kind of ground, each made to repeat without a seam
//   bark     wrapped round every tree trunk and limb
//   leaves   one sheet of four squares: a spray of broad leaves, a spray of small ones, plain white, and a frond.
//            The leaves are nearly white with a see-through background; the model's own colour decides the green.
//   average  the average colour of each ground picture, so the grass blades match the ground they grow from
// Generated with Higgsfield (gpt_image_2_6) on 2026-12-02 and prepared with the steps in assets/README.md, "Textures".
// Pictures load only when the page comes from a web server (node assets/serve.mjs); a double-clicked file falls back to noise.
const TEXTURE_FILES = {
  ground: { jungle: "textures/jungle.jpg", grass: "textures/grass.jpg", mud: "textures/mud.jpg", rock: "textures/rock.jpg", swamp: "textures/swamp.jpg", sand: "textures/sand.jpg" },
  bark: "textures/bark.jpg",
  leaves: "textures/leaves.png",
  average: { grass: [81, 134, 28], jungle: [95, 74, 49], mud: [116, 86, 65], rock: [127, 125, 119], swamp: [86, 78, 47], sand: [177, 159, 134], bark: [121, 109, 83] },
};
