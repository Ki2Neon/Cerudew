//! Desktop image editor contract. A command refers to an authorized node or a
//! specific occurrence in a revision of an attached document, never a raw path.
use super::file_workspace::FileNode;
use cerudew_core::image_edit as core;
use serde::{Deserialize, Serialize};
macro_rules! payload {
    ($item:item) => {
        #[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
        #[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(export))]
        #[serde(rename_all = "camelCase")]
        $item
    };
}
macro_rules! choices {
    ($wire:ident,$ty:ident,$($v:ident),+) => {
        payload!{#[derive(Copy, Eq)] pub enum $wire { $($v),+ }}
        impl From<core::$ty> for $wire {
            fn from(v:core::$ty)->Self {match v {$(core::$ty::$v=>Self::$v),+}}
        }
        impl From<$wire> for core::$ty {
            fn from(v:$wire)->Self {match v {$($wire::$v=>Self::$v),+}}
        }
    };
}
choices!(
    ImageTool,
    Kind,
    Line,
    Arrow,
    DoubleArrow,
    Rect,
    Rounded,
    Ellipse,
    Triangle,
    Polygon,
    Pen,
    Marker,
    Text,
    Erase,
    Restore
);
choices!(ImageMode, Mode, Draw, Crop, Size, Tone, Background);
choices!(ImageAlign, Alignment, Left, Center, Right);
choices!(ImageArrow, ArrowHead, Open, Triangle, Diamond);
macro_rules! fields {
    ($(#[$extra:meta])* $wire:ident,$ty:ident,$( $(#[$attr:meta])* $field:ident:$type:ty),+) => {
        payload!{$(#[$extra])* pub struct $wire {$( $(#[$attr])* pub $field:$type),+}}
        impl From<core::$ty> for $wire {
            #[allow(clippy::useless_conversion)]
            fn from(v:core::$ty)->Self {Self {$($field:v.$field.into()),+}}
        }
        impl From<$wire> for core::$ty {
            #[allow(clippy::useless_conversion)]
            fn from(v:$wire)->Self {Self {$($field:v.$field.into()),+}}
        }
    };
}
fields!(ImageRect,Rect,x:f32,y:f32,w:f32,h:f32);
fields!(ImageGeometry,Geometry,angle:f32,flip_x:bool,flip_y:bool,crop:ImageRect,output:Option<(u32,u32)>);
fields!(ImageTone,Tone,brightness:f32,exposure:f32,contrast:f32,saturation:f32,hue:f32,temperature:f32,highlights:f32,shadows:f32,gamma:f32);
fields!(ImageSettings,Settings,geometry:ImageGeometry,tone:ImageTone,feather:f32,background:Option<u32>);
// Version 1 sidecars used a fixed four-stroke arrowhead.
fn legacy_head_scale() -> f32 {
    4.
}
fields!(ImageStyle,Style,stroke:u32,fill:Option<u32>,thickness:f32,dashed:bool,opacity:f32,head:ImageArrow,#[serde(default="legacy_head_scale")] head_scale:f32,font:String,font_size:f32,bold:bool,align:ImageAlign,outline:Option<u32>);
fields!(#[derive(Eq)] #[serde(default)] ImageDrawing,Drawing,
    stroke:u32,fill:Option<u32>,thickness:Option<u32>,dashed:bool,opacity:u32,
    head:ImageArrow,head_scale:u32,marker_color:u32,marker_size:Option<u32>,marker_opacity:u32,
    text_color:u32,text_background:Option<u32>,outline:Option<u32>,outline_size:Option<u32>,
    font:String,font_size:Option<u32>,bold:bool,align:ImageAlign,recent:Vec<u32>);
impl Default for ImageDrawing {
    fn default() -> Self {
        core::Drawing::default().into()
    }
}

payload! {
    #[serde(tag="kind",rename_all_fields="camelCase")]
    pub enum ImageSource {
        Workspace{node:FileNode},
        Markdown{session_id:String,revision:u64,offset_utf16:u32},
        Preview{session_id:String,revision:u64,line:u32,ordinal:u32},
    }
}
payload! {
    #[serde(tag="kind",rename_all_fields="camelCase")]
    pub enum ImageIntent {
        Select{id:Option<u32>},Settings{settings:ImageSettings},
        Turn{clockwise:bool},Flip{horizontal:bool},Trim{angle:f32},
        Resize{width:f32,height:f32,percent:bool,locked:bool,by_height:bool},
        Insert{tool:ImageTool,points:Vec<[f32;3]>,style:ImageStyle,text:String},
        Change{id:u32,style:ImageStyle,text:String},Transform{id:u32,matrix:[f32;6]},
        Copy{id:u32},Cut{id:u32},Paste{at:[f32;2]},
        Duplicate{id:u32}, Delete{id:u32},Raise{id:u32,up:bool},Lock{id:u32},Visibility{id:u32},
        Segment,ClearMask,Reset,Undo,Redo,Snapshot,
    }
}
payload! { pub struct ImageInk { pub matrix:[f32;6], pub width:f32,pub height:f32 } }
// Coordinates in the unpadded ink tile. Sent only for line-like objects,
// including unselected lines, so pointer hit tests need no IPC round trip.
payload! {
    pub struct ImageLine {
        pub start:[f32;2],pub end:[f32;2],pub radius:f32,pub head:Option<ImageArrow>,pub head_length:f32,
    }
}
payload! {
    pub struct ImageItem {
        pub id:u32, pub tool:ImageTool, pub label:String, pub visible:bool,pub locked:bool,
        pub matrix:[f32;6],pub width:f32,pub height:f32,pub margin:f32,pub raster:u64,pub ink:Option<ImageInk>,
        pub line:Option<ImageLine>,
    }
}
payload! {
    pub struct ImageSelection {pub id:u32,pub style:ImageStyle,pub text:String,pub preview:Vec<[f32;3]>}
}
payload! {
    pub struct ImagePatch {
        pub token:String, pub name:String, pub revision:u64, pub photo:u64, pub dirty:bool,
        pub can_undo:bool, pub can_redo:bool, pub can_paste:bool, pub settings:ImageSettings, pub has_mask:bool,
        pub width:u32,pub height:u32,pub source:(u32,u32),pub natural:(f32,f32),pub extent:(f32,f32),
        pub matrix:[f32;6],pub items:Vec<ImageItem>,pub order:Option<Vec<u32>>,
        pub selection_changed:bool, pub selection:Option<ImageSelection>,
        pub warning:Option<String>,
    }
}
payload! {pub enum ImageSaveMode { Save, SaveAs, Export }}
payload! {
    pub struct ImageReplacement {
        pub session_id:String,pub revision:u64,pub from_utf16:u32,pub to_utf16:u32,pub insert:String,
    }
}
payload! {
    pub struct ImageSaved {
        pub patch:ImagePatch, pub change:Option<ImageReplacement>, pub node:Option<FileNode>,
        pub name:String, pub converted:bool,
    }
}
payload! {pub struct ImageProgress {pub operation:String,pub stage:String}}
payload! {pub struct ImageDraft {pub generation:u64,pub width:u32,pub height:u32,pub matrix:[f32;6]}}
payload! {pub struct ImageFileChanged {pub path:String,pub version:String}}

payload! {pub enum ImageAuxTool { Select, Crop, Baseline, Pan }}
payload! {#[serde(untagged)] pub enum ImageActiveTool { Aux(ImageAuxTool), Mark(ImageTool) }}
impl From<ImageActiveTool> for core::tools::Tool {
    fn from(value: ImageActiveTool) -> Self {
        match value {
            ImageActiveTool::Aux(ImageAuxTool::Select) => Self::Select,
            ImageActiveTool::Aux(ImageAuxTool::Crop) => Self::Crop,
            ImageActiveTool::Aux(ImageAuxTool::Baseline) => Self::Baseline,
            ImageActiveTool::Aux(ImageAuxTool::Pan) => Self::Pan,
            ImageActiveTool::Mark(k) => Self::Mark(k.into()),
        }
    }
}
impl From<core::tools::Tool> for ImageActiveTool {
    fn from(value: core::tools::Tool) -> Self {
        use core::tools::Tool;
        match value {
            Tool::Select => Self::Aux(ImageAuxTool::Select),
            Tool::Crop => Self::Aux(ImageAuxTool::Crop),
            Tool::Baseline => Self::Aux(ImageAuxTool::Baseline),
            Tool::Pan => Self::Aux(ImageAuxTool::Pan),
            Tool::Mark(k) => Self::Mark(k.into()),
        }
    }
}
payload! {
    #[serde(tag="kind",rename_all_fields="camelCase")]
    pub enum ImageToolIntent{
        Switch{mode:ImageMode},Choose{tool:ImageActiveTool},
        Initialize{drawing:Option<ImageDrawing>,shorter:u32},
        Remember{tool:ImageTool,before:ImageStyle,style:ImageStyle},Color{value:u32},Escape{held_ms:u32},View
    }
}
payload! {pub struct ImageToolView{
    pub mode:ImageMode,pub tool:ImageActiveTool,pub style:ImageStyle,pub drawing:ImageDrawing,pub close:bool
}}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restore_v1_arrow_style_and_preserve_new_custom_values() {
        let mut json = serde_json::to_value(ImageStyle::from(core::Style::default())).unwrap();
        assert_eq!(json["headScale"], 6.);
        json.as_object_mut().unwrap().remove("headScale");
        let legacy = serde_json::from_value::<ImageStyle>(json).unwrap();
        assert_eq!(legacy.head_scale, 4.);
    }
}
